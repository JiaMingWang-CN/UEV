// Project-specific driving code for .uev/control.mjs. Replace every placeholder.
//
// ctx offers:
//   exec(cmd, args, {cwd, env, input, timeout, expectedCode})  run to completion, returns {code, stdout, stderr}
//   spawn(cmd, args, {cwd, env})                 background process, stopped automatically
//   request(url, {method, headers, json, body})  HTTP, returns {status, headers, text, json}
//   waitFor(probe, {timeout, label})             poll until probe returns a truthy value
//   save(name, data)                             store a screenshot, trace or other evidence
//   port()  scratch  root  assert  sleep(ms)     free port, disposable directory, project root, node:assert/strict
//   app                                          the value returned by start
// Await exec calls before the step returns. Put retryable checks inside waitFor, e.g.
// await ctx.waitFor(async () => (await ctx.exec('db-ready')).code === 0, { label: 'database' });
// exec expects exit 0. For an intentional rejection use { expectedCode: 1 } and check stderr and side effects.
// exec and request save their own evidence. Arguments and bodies are stored: never pass real credentials.

export const app = {
  // Start from empty, isolated data and return once the app is usable.
  async start(ctx) {
    throw Error('Describe how to start this app in .uev/journeys.mjs');
    // const port = await ctx.port();
    // ctx.spawn('node', ['server.js'], { env: { PORT: String(port), DATA_DIR: ctx.scratch } });
    // const url = `http://127.0.0.1:${port}`;
    // await ctx.waitFor(async () => (await fetch(url + '/health')).ok, { label: 'health check' });
    // return { url };
  },
  // Prove this is the right build and that it is usable, not just listening.
  async doctor(ctx) {},
  // Optional: reset(ctx) before each journey, stop(ctx), timeout and startTimeout in ms.
};

// One journey per (auto) ID in .uev/features. Act as a user would, then check the effect through a second view.
export const journeys = {
  // 'note-create': async ctx => {
  //   const made = await ctx.request(ctx.app.url + '/notes', { method: 'POST', json: { title: 'review-42' } });
  //   ctx.assert.equal(made.status, 201);
  //   const all = await ctx.request(ctx.app.url + '/notes');
  //   ctx.assert.equal(all.json.filter(n => n.title === 'review-42').length, 1);
  // },
};
