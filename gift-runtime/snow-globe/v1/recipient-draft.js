import { framePhoto, fullPhoto, openPhotoBitmap } from './photo-layout.js';
import { sharedLetters } from './draft-letters.js';

export async function receiveGift(token, ownerPreview = false, inspecting = false) {
  const request = {headers:{Authorization:'Bearer '+token},cache:'no-store',referrerPolicy:'no-referrer'};
  const endpoint = inspecting ? '/admin/personal-gifts/'+encodeURIComponent(token)+'/inspect/data?view=scene' : location.pathname.replace(/\/runtime\/.*$/, '/server')+(ownerPreview ? '?role=owner' : '?role=recipient');
  const response = await fetch(endpoint,request);
  if (!response.ok) throw new Error('Подарок недоступен.');
  const {id,draft:stored,photo} = await response.json();
  const draft = {recipient:"",sender:"",title:"",notes:[],main:null,...stored};
  const {letters,main} = sharedLetters({...draft,main:draft.main ?? {enabled:false}});
  const config = {
    id, recipient:draft.recipient, address:draft.recipient, sender:draft.sender, senderLine:draft.sender,
    title:draft.title, photo:null, letters:new Map(letters), main
  };
  if (!photo) return {config,theme:draft.theme};
  const media = await fetch(endpoint+'&photo=1',request);
  if (!media.ok) throw new Error('Не удалось получить фотографию подарка.');
  const blob = await media.blob();
  const image = await openPhotoBitmap(blob);
  try {
    const [frame,full] = await Promise.all([framePhoto(image,photo.crop),fullPhoto(image,photo.crop.rotation,blob)]);
    return {config,theme:draft.theme,photo:{frame:URL.createObjectURL(frame),full:URL.createObjectURL(full)}};
  } finally { image.close?.(); }
}
