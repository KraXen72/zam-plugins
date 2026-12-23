// The singing engine off the main thread. The build puts psola.js above this.
const psTakes = new Map();
self.onmessage = ({ data }) => {
  const { id, take, read, known, drop, job } = data;
  try {
    for (const file of drop ?? []) psTakes.delete(file);
    if (known) {
      psTakes.set(known.file, known.take);
      self.postMessage({ id });
    } else if (read) {
      self.postMessage({ id, pcm: psAnalyze(read.x, read.hz) });
    } else if (take) {
      psTakes.set(take.file, psAnalyze(take.x, take.hz));
      self.postMessage({ id });
    } else if (job) {
      const { pcm } = psPlay(job, psTakes);
      self.postMessage({ id, pcm }, [pcm.buffer]);
    }
  } catch (e) {
    self.postMessage({ id, error: String(e?.message ?? e) });
  }
};
