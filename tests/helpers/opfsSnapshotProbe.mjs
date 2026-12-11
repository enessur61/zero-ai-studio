export function isOpfsProbeFile(name) {
  return typeof name === 'string' && name.startsWith('zero-video-probe-');
}

export function createOpfsProbeHandle(isReadable = () => true) {
  let payload;
  return {
    async createWritable() {
      return {
        async write(blob) { payload = blob; },
        async close() {},
      };
    },
    async getFile() {
      return {
        async text() {
          if (!isReadable()) throw new DOMException('OPFS file removed', 'NotFoundError');
          return payload.text();
        },
      };
    },
  };
}
