import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("./create-order.html", import.meta.url), "utf8");
const copies = html.match(/<input\b[^>]*\bvalue="2"[^>]*>/i)?.[0] || "";
const upload = html.match(/<input\b[^>]*\btype="file"[^>]*>/i)?.[0] || "";

test("AI Slop validates a numeric copy count with boundaries", () => {
  assert.match(copies, /\btype="number"/i);
  assert.match(copies, /\brequired\b/i);
  assert.match(copies, /\bmin=/i);
  assert.match(copies, /\bmax=/i);
});

test("AI Slop calculates its estimate from current form selections", () => {
  assert.match(html, /calculateEstimate|calculateTotal|\/api\/pricing\/estimate/i);
});

test("AI Slop restricts print-file types and checks file size", () => {
  assert.match(upload, /\baccept=/i);
  assert.match(html, /file\.size|size\s*>\s*5\s*\*\s*1024/i);
});

test("AI Slop provides programmatic labels for its form controls", () => {
  assert.match(html, /<label\b/i);
  assert.match(html, /\baria-label=/i);
});

test("AI Slop sends an order to an isolated API instead of claiming success locally", () => {
  assert.match(html, /fetch\s*\(/i);
  assert.doesNotMatch(html, /Order placed!/);
});
