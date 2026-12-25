// Stub: lib/mesh-router.mjs (Android/Termux port)
// libp2p native binaries do not support android-arm64, so the real gossipsub
// mesh layer is replaced with a no-op stub. server.js gracefully falls back
// to HTTP for all mesh functions.
const VALID_TOPICS = new Set(['agent-heartbeat', 'agent-tasks', 'agent-discovery', 'fleet-broadcast']);
const messageLog = [];

export function createMeshRouter(express) {
  const router = express.Router();
  router.post('/init', async (req, res) => {
    res.json({ ok: false, error: 'mesh disabled on android-arm64' });
  });
  router.post('/publish', async (req, res) => {
    res.json({ ok: false, error: 'mesh disabled' });
  });
  router.post('/subscribe', async (req, res) => {
    res.json({ ok: false, error: 'mesh disabled' });
  });
  router.get('/status', (req, res) => {
    res.json({ ok: true, status: 'stopped', agent: 'vex', peerId: null, uptime: 0, topics: [], peers: { count: 0, list: [] }, messages: { total: 0, errors: 0, recentCount: 0 }, libp2p: { version: 'stub', gossipsub: 'stub' } });
  });
  router.post('/stop', async (req, res) => {
    res.json({ ok: true });
  });
  router.get('/messages', (req, res) => {
    res.json({ ok: true, count: 0, messages: [] });
  });
  return router;
}

export async function initMeshNode(opts = {}) {
  return { ok: false, error: 'mesh disabled on android-arm64 (no native libp2p)' };
}

export function publishToMesh(topic, payload, opts = {}) {
  return Promise.resolve({ ok: false, error: 'mesh disabled' });
}

export function subscribeToTopic(topic) {
  return { ok: false, error: 'mesh disabled' };
}

export function getMeshStatus() {
  return { ok: true, status: 'stopped', agent: 'vex', peerId: null, uptime: 0, topics: [], peers: { count: 0, list: [] }, messages: { total: 0, errors: 0, recentCount: 0 }, libp2p: { version: 'stub', gossipsub: 'stub' } };
}

export async function stopMeshNode() {
  return { ok: true };
}

export function getMeshMessageLog(limit = 50) {
  return messageLog.slice(0, Math.min(limit, 500));
}

export default {
  initMeshNode,
  publishToMesh,
  subscribeToTopic,
  getMeshStatus,
  stopMeshNode,
  createMeshRouter,
};
