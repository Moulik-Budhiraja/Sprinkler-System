import express from "express";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, deflate, gzip } from "node:zlib";

const brotli = promisify(brotliCompress);
const encode = {
  gzip: promisify(gzip),
  deflate: promisify(deflate),
  br: (data) => brotli(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }),
};
const week = 7 * 24 * 60 * 60;

async function prepare(file, encoding) {
  try {
    const [bytes, { mtime }] = await Promise.all([readFile(file).then(encode[encoding]), stat(file)]);
    return { bytes, modified: mtime.toUTCString() };
  } catch (error) {
    console.warn("Could not precompress", file, error.message);
    return null;
  }
}

// Prepare the two big scripts once while the server starts. The controls and the
// scheduler can start even if the 3D library is missing or still compressing.
export function threeModules(directory) {
  const router = express.Router();
  for (const name of ["three.module.js", "three.core.js"]) {
    const file = path.join(directory, "build", name);
    const variants = { gzip: prepare(file, "gzip") };

    router.get(`/build/${name}`, (req, res, next) => {
      res.vary("Accept-Encoding");
      const encoding = req.acceptsEncodings("gzip", "br", "deflate", "identity");
      if (!encoding) return res.status(406).end();
      if (encoding === "identity" || req.headers.range || req.headers["if-match"] || req.headers["if-unmodified-since"]) return next();

      // Only prepare the less common encodings if someone asks for them.
      variants[encoding] ??= prepare(file, encoding);
      variants[encoding].then((variant) => {
        if (!variant) return next();
        res.type("js").set({
          "Cache-Control": `public, max-age=${week}`,
          "Last-Modified": variant.modified,
          "Content-Encoding": encoding,
        }).send(variant.bytes);
      }).catch(next);
    });
  }
  router.use(express.static(directory, { maxAge: week * 1000 }));
  return router;
}
