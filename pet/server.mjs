import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Plugin } from '@opencode/plugin';
import { Rpc } from '@opencode/plugin/rpc';
import * as engine from './engine.mjs';
import * as point from './point.mjs';

const KEY = 'state', TIMEOUT = 8 * 60_000, POINT_TIMEOUT = 60_000;
const POINT_MODEL = 'claude-agent/opus#low';
const FOLDER = join(homedir(), '.local', 'share', 'opencode', 'pet');
// Pointing has its own folder, so its transcripts can be deleted without touching anything else.
const POINT_FOLDER = FOLDER + '-point';
const ACTIONS = ['add', 'update', 'pause', 'resume', 'done', 'remove', 'dismiss', 'check'];
const FIELDS = {
  action: { type: 'string', enum: ACTIONS },
  id: { type: 'string', description: 'Duty or finding id. Omit with pause or resume to rest or wake the pet.' },
  title: { type: 'string', description: 'Short duty name' },
  brief: { type: 'string', description: 'What to look for, which sources to trust and what deserves attention' },
  every: { type: 'number', description: 'Minutes between checks, 30 to 10080. Defaults to 120.' },
};
const Pet = Rpc.define({
  id: 'pet',
  methods: {
    state: { input: { type: 'object', additionalProperties: false }, output: { type: 'object' } },
    act: { input: { type: 'object', properties: FIELDS, required: ['action'], additionalProperties: false }, output: { type: 'object' } },
    point: {
      input: {
        type: 'object', additionalProperties: false, required: ['question', 'rect'],
        properties: {
          question: { type: 'string' },
          rect: {
            type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'],
            properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
          },
        },
      },
      output: { type: 'object' },
    },
  },
  events: {},
});

// Page text is untrusted, so a check can search and read the web and do nothing else.
const NOTHING = [{ action: '*', resource: '*', effect: 'deny' }];
const PERMISSIONS = [
  ...NOTHING,
  { action: 'websearch', resource: '*', effect: 'allow' },
  { action: 'webfetch', resource: '*', effect: 'allow' },
];

// "provider/model" or "provider/model#variant"
function parseModel(ref) {
  const [, providerID, id, variant] = /^([^/]+)\/([^#]+)(?:#(.+))?$/.exec(String(ref ?? '')) ?? [];
  return providerID ? { providerID, id, ...(variant && { variant }) } : undefined;
}

// OpenCode loads one plugin instance per folder. They share this process and one stored state.
const shared = globalThis[Symbol.for('model-tools.pet')] ??= { chain: Promise.resolve(), sessions: new Set() };
// Sessions of running checks, so any instance can stop them.
shared.checks ??= new Set();

export default Plugin.define({
  id: 'model-tools.pet',
  async setup(ctx) {
    const load = async () => ({ ...engine.empty(), ...await ctx.storage.get(KEY) });
    const update = change => {
      const next = shared.chain.then(async () => {
        const state = await load(), result = change(state);
        await ctx.storage.set(KEY, state);
        return result;
      });
      shared.chain = next.catch(() => {});
      return next;
    };
    const model = parseModel(ctx.options?.model);
    const pointModel = parseModel(ctx.options?.pointModel ?? POINT_MODEL);
    const active = new Set();
    let closed = false;

    // Runs one prompt in its own session and returns the reply. A failed session is removed.
    async function ask({ title, text, files, permissions, metadata, model, timeout, directory = FOLDER, onStart }) {
      mkdirSync(directory, { recursive: true });
      let sessionID, timer;
      try {
        ({ id: sessionID } = await ctx.session.create({ title, location: { directory }, permissions, metadata, model }));
        active.add(sessionID);
        shared.sessions.add(sessionID);
        onStart?.(sessionID);
        await ctx.session.prompt({ sessionID, text, files });
        await Promise.race([ctx.session.wait({ sessionID }),
          new Promise((_, no) => { timer = setTimeout(() => no(new Error('Timed out.')), timeout); })]);
        const last = (await ctx.session.context({ sessionID })).filter(m => m.type === 'assistant').at(-1);
        if (last?.error) throw new Error(last.error.message ?? 'The model failed.');
        return { sessionID, text: (last?.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n') };
      } catch (e) {
        if (sessionID) {
          await ctx.session.interrupt({ sessionID, resume: false }).catch(() => {});
          await ctx.session.remove({ sessionID }).catch(() => {});
        }
        throw e;
      } finally {
        clearTimeout(timer);
        active.delete(sessionID);
      }
    }

    async function check(id) {
      const duty = await update(s => engine.claim(s, id, Date.now()));
      if (!duty) return;
      const previous = duty.sessionID, started = duty.running;
      let sessionID, running;
      try {
        const reply = await ask({ title: `Pet: ${duty.title}`, text: engine.prompt(await load(), duty, Date.now()),
          permissions: PERMISSIONS, metadata: { pet: id }, model, timeout: TIMEOUT,
          onStart: s => { running = s; shared.checks.add(s); } });
        sessionID = reply.sessionID;
        const report = engine.parse(reply.text);
        await update(s => engine.finish(s, id, report, Date.now(), sessionID));
        // Keep only the newest thread for each duty.
        if (previous) await ctx.session.remove({ sessionID: previous }).catch(() => {});
      } catch (e) {
        if (sessionID) await ctx.session.remove({ sessionID }).catch(() => {});
        await update(s => {
          // Rest already released this duty.
          if (s.duties.find(d => d.id === id)?.running !== started) return;
          engine.fail(s, id, closed ? 'OpenCode closed.' : String(e?.message ?? e), Date.now());
        });
      } finally {
        shared.checks.delete(running);
      }
    }

    // Looks at one display once. The screenshot and its session are deleted whatever happens.
    async function find({ question, rect }) {
      const wanted = question.replace(/\s+/g, ' ').trim().slice(0, 500);
      if (!wanted) throw new Error('Say what you are looking for.');
      const shot = await point.capture(rect);
      try {
        const reply = await ask({ title: 'Pet: pointing', text: point.prompt(wanted, shot.size), permissions: NOTHING,
          files: [{ uri: pathToFileURL(shot.file).href, name: 'screen.jpg' }], metadata: { pet: 'point' }, model: pointModel, timeout: POINT_TIMEOUT, directory: POINT_FOLDER });
        await ctx.session.remove({ sessionID: reply.sessionID }).catch(() => {});
        return point.parse(reply.text, shot.size, rect);
      } finally {
        await shot.discard();
        await point.forget(POINT_FOLDER);
        // The CLI can write its last lines after the session is gone.
        setTimeout(() => void point.forget(POINT_FOLDER), 5000).unref?.();
      }
    }

    const start = id => void check(id).catch(e => console.error('pet check failed', e));
    async function tick() {
      const duty = engine.due(await load(), Date.now());
      if (duty && !closed) start(duty.id);
    }

    async function act(input) {
      if (input.action === 'check') {
        const state = await load();
        if (!state.duties.some(d => d.id === input.id)) throw new Error('No duty has that id.');
        if (engine.running(state, Date.now())) throw new Error('Already checking something. Try again in a few minutes.');
        start(input.id);
      } else {
        await update(s => engine.act(s, input, Date.now()));
        if (input.action === 'pause' && !input.id) {
          for (const sessionID of shared.checks) void ctx.session.interrupt({ sessionID, resume: false }).catch(() => {});
        }
      }
      return load();
    }

    await ctx.rpc.register(Pet, { state: load, act, point: find });
    await ctx.tool.transform(editor => editor.add({
      name: 'pet',
      description: `Manage the desktop pet, which searches the web in the background for the person's ongoing duties. Use it when they ask the pet or pig to watch, follow or look for something, or ask what it found. Actions: list, ${ACTIONS.join(', ')}.`,
      input: { type: 'object', properties: { ...FIELDS, action: { type: 'string', enum: ['list', ...ACTIONS] } }, required: ['action'], additionalProperties: false },
      execute: async (input, context) => {
        if (shared.sessions.has(context.sessionID)) throw new Error('A pet check cannot change duties.');
        return { content: JSON.stringify(input.action === 'list' ? await load() : await act(input)) };
      },
    }));

    const timer = setInterval(() => void tick().catch(() => {}), 60_000);
    timer.unref?.();
    return () => {
      closed = true;
      clearInterval(timer);
      for (const sessionID of active) void ctx.session.interrupt({ sessionID, resume: false }).catch(() => {});
    };
  },
});
