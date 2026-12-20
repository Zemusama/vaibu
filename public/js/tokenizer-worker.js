// Web Worker : construit le tokeniseur kuromoji (IPADIC) hors du fil principal.
let tokenizer = null;
let loaded = 0;
const TOTAL = 23_700_000; // taille approx. des fichiers du dictionnaire (base64)

self.__kuromojiProgress = (url, bytes) => {
  loaded += bytes;
  self.postMessage({ type: "progress", loaded, total: TOTAL });
};

self.onmessage = e => {
  const { type, id, base, text } = e.data;
  if (type === "init") {
    importScripts("../vendor/kuromoji-0.1.2-vaibu.js");
    kuromoji.builder({ dicPath: "../kdict/" }).build((err, t) => {
      if (err) { self.postMessage({ type: "error", message: String(err && err.message || err) }); return; }
      tokenizer = t;
      self.postMessage({ type: "ready" });
    });
  } else if (type === "tokenize") {
    try {
      const toks = tokenizer.tokenize(text).map(t => [
        t.surface_form, t.pos, t.pos_detail_1, t.basic_form, t.reading || "", t.conjugated_type, t.word_position
      ]);
      self.postMessage({ type: "result", id, toks });
    } catch (err) {
      self.postMessage({ type: "result", id, error: String(err) });
    }
  }
};
