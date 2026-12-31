// Keep the previous total allowance for ten scene images. Large photos
// can use the unused share, without ten concurrent full-resolution decodes.
export const sceneImageBudget=200*1024*1024;

async function sceneJpeg(file: File): Promise<string> {
  const url=URL.createObjectURL(file);
  const image=new Image();
  const canvas=document.createElement('canvas');
  try {
    await new Promise<void>((resolve,reject)=>{
      image.onload=()=>resolve();
      image.onerror=()=>reject(new Error('„'+file.name+'“ konnte nicht geöffnet werden.'));
      image.src=url;
    });
    const width=image.naturalWidth, height=image.naturalHeight;
    if(!width||!height)throw Error('Das Szenenbild hat kein lesbares Format.');
    const scale=Math.min(1,1920/Math.max(width,height));
    canvas.width=Math.max(1,Math.round(width*scale));
    canvas.height=Math.max(1,Math.round(height*scale));
    const context=canvas.getContext('2d');
    if(!context)throw Error('Bildverarbeitung ist auf diesem Gerät nicht verfügbar.');
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const result=canvas.toDataURL('image/jpeg',0.84);
    if(!result.startsWith('data:image/jpeg;base64,'))throw Error('Das Szenenbild konnte nicht vorbereitet werden.');
    return result;
  } finally {
    image.onload=image.onerror=null;
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
    canvas.width=canvas.height=0;
  }
}

export async function prepareSceneImages(files: readonly File[], current:()=>boolean, decode=sceneJpeg) {
  const selected=files.filter(file=>file.type.startsWith('image/')).slice(0,10);
  if(!selected.length)throw Error('Bitte wähle gültige Bilddateien aus.');
  if(selected.reduce((total,file)=>total+file.size,0)>sceneImageBudget){
    throw Error('Die Fotos dieser Auswahl sind zusammen größer als 200 MiB. Bitte wähle weniger Bilder aus.');
  }
  const images:string[]=[];
  for(const file of selected){
    if(!current())return;
    images.push(await decode(file));
  }
  return current()?images:undefined;
}
