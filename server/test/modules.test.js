import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { get } from "node:http";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import compression from "compression";
import express from "express";
import ejs from "ejs";
import { threeModules } from "../modules.js";

const directory = fileURLToPath(new URL("../node_modules/three", import.meta.url));

test("the page starts both parts of Three and the right yard in parallel", async () => {
  const template = await readFile(new URL("../views/index.ejs", import.meta.url), "utf8");
  const model = "/house/v2/house.js";
  for (const [house, geometry] of [["", ""], [model, ""], [model, "/house/v2/yard.gz"]]) {
    const page = ejs.render(template, { house, geometry });
    const mesh = page.match(/<link rel="preload" as="fetch" href="([^"]*)"[^>]*>/);
    assert.equal(mesh?.[1] ?? "", geometry);
    if (geometry) {
      assert.doesNotMatch(mesh[0], /\bcrossorigin\b/i, "WebKit must reuse the local mesh request");
      assert.match(mesh[0], /fetchpriority="low"/);
    }
    const urls = Array.from(page.matchAll(/rel="modulepreload" href="([^"]*)"/g), (match) => match[1]);
    const map = page.indexOf('type="importmap"');
    assert.ok(map >= 0 && map < page.indexOf('rel="modulepreload"'));
    assert.ok(urls.includes("/three/build/three.module.js"));
    assert.ok(urls.includes("/three/build/three.core.js"));
    assert.ok(urls.includes(house || "/scripts/yard/sample.js"));
    if (house) assert.ok(!urls.includes("/scripts/yard/sample.js"));
  }
});

test("the precompressed modules honor browser encodings and cache validators", async (t) => {
  const app = express();
  app.use(compression());
  app.use("/three", threeModules(directory));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));

  // Read the actual bytes on the wire, before fetch would decompress them.
  const request = (path, encoding, headers = {}, method = "GET") => new Promise((resolve, reject) => {
    const url = `http://127.0.0.1:${server.address().port}/three/${path}`;
    get(url, { method, headers: { "Accept-Encoding": encoding, ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (data) => chunks.push(data));
      response.on("error", reject);
      response.on("end", () => resolve({ ...response.headers, status: response.statusCode, body: Buffer.concat(chunks) }));
    }).on("error", reject);
  });

  for (const file of ["build/three.module.js", "build/three.core.js"]) {
    const source = await readFile(`${directory}/${file}`);
    const compressed = await request(file, "gzip, deflate");
    assert.equal(compressed.status, 200);
    assert.equal(compressed.vary, "Accept-Encoding");
    assert.equal(compressed["content-encoding"], "gzip");
    assert.match(compressed["content-type"], /javascript/);
    assert.equal(compressed["cache-control"], "public, max-age=604800");
    assert.equal(Number(compressed["content-length"]), compressed.body.length);
    assert.deepEqual(gunzipSync(compressed.body), source);
    for (const headers of [{ "If-None-Match": compressed.etag }, { "If-Modified-Since": compressed["last-modified"] }]) {
      const cached = await request(file, "gzip", headers);
      assert.equal(cached.status, 304);
      assert.equal(cached.vary, "Accept-Encoding");
      assert.equal(cached.body.length, 0);
    }
    const head = await request(file, "gzip", {}, "HEAD");
    assert.equal(head["content-length"], compressed["content-length"]);
    assert.equal(head.body.length, 0);
    const plain = await request(file, "gzip;q=0", { "If-None-Match": compressed.etag });
    assert.equal(plain["content-encoding"], undefined);
    assert.deepEqual(plain.body, source);
    const brotli = await request(file, "br, gzip;q=0.1");
    assert.equal(brotli["content-encoding"], "br");
    assert.deepEqual(brotliDecompressSync(brotli.body), source);
    const deflated = await request(file, "deflate, gzip");
    assert.equal(deflated["content-encoding"], "deflate");
    assert.deepEqual(inflateSync(deflated.body), source);
    const range = await request(file, "identity", { Range: "bytes=0-99" });
    assert.equal(range.status, 206);
    assert.deepEqual(range.body, source.subarray(0, 100));
    assert.equal((await request(file, "*;q=0")).status, 406);
  }
  assert.equal((await request("examples/jsm/controls/OrbitControls.js", "identity")).status, 200);
  assert.equal((await request("build/missing.js", "gzip")).status, 404);
});
