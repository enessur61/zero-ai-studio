import { previewExportSlot } from '../../../lib/sceneVideoStore.ts';

const limit=65*1024*1024;
type Slot=(action:'read'|'replace'|'clear',bytes?:ArrayBuffer)=>Promise<ArrayBuffer|undefined>;

/** Only an unavailable OPFS root qualifies. Do not retry corrupt data, a
 * denied permission, a full volume or a failed write through another store. */
export function canUsePreviewSlot(error:unknown) {
  return typeof error==='object' && error!==null && 'name' in error &&
    (error.name==='UnknownError' || error.name==='NotSupportedError');
}

/** A file-like adapter for the existing verified checkpoint protocol. No
 * alternative restore path. Body hashes, manifest and exact project identity
 * are still checked by the same reader after every save and every reload. */
export function previewExportDirectory(fileName:string,storage:Slot=previewExportSlot) {
  function check(name:string) {
    if(name!==fileName)throw new DOMException('Kein Eintrag','NotFoundError');
  }
  return {
    previewCache:true as const,
    async removeEntry(name:string){check(name);await storage('clear');},
    async getFileHandle(name:string) {
      check(name);
      return {
        async getFile() {
          const value=await storage('read');
          if (value===undefined)throw new DOMException('Kein Eintrag','NotFoundError');
          if (!(value instanceof ArrayBuffer) || !value.byteLength || value.byteLength>limit)throw Error('Lokale Sicherung ungültig.');
          return new Blob([value]);
        },
        async createWritable(){
          let parts:Blob[]|undefined=[],size=0;
          return {
            async write(input:Blob) {
              if(!parts || !(input instanceof Blob) || !input.size || (size+=input.size)>limit) {
                parts=undefined;
                throw Error('Lokale Sicherung unvollständig oder zu groß.');
              }
              parts.push(input);
            },
            async abort(){parts=undefined;},
            async close(){
              if(!parts?.length)throw Error('Lokale Sicherung unvollständig.');
              const body=new Blob(parts);
              parts=undefined;
              const bytes=await body.arrayBuffer();
              if (bytes.byteLength!==size)throw Error('Lokale Sicherung unvollständig.');
              await storage('replace',bytes);
            },
          };
        },
      };
    },
  };
}
