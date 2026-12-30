// Minifies scripts on a separate thread, so the web server keeps answering while Terser works.
const { parentPort } = require('worker_threads');
const T = require('./minify.js');
parentPort.on('message', async ({ id, src, module }) => {
  try {
    const r = await T.minify(src, { module, ecma: 2020, compress: { passes: 2 }, mangle: true, format: { comments: false } });
    parentPort.postMessage({ id, code: r && r.code });
  } catch (e) { parentPort.postMessage({ id, err: e.message }); }
});
