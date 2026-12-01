export const toys = ['Полярная звезда', 'Хрустальная снежинка', 'Зимний домик', 'Лесной оленёнок',
  'Лунный свет', 'Золотая шишка', 'Золотой колокольчик'];
const placement = [1,4,6,2,3,7,5];
export const shortLimit = 500, mainLimit = 2500, titleLimit = 50;
export const minLetters = 3, maxLetters = toys.length;
export const textLength = value => Array.from(value).length;
export const limitLetter = (value, limit) => Array.from(value).slice(0,limit).join('');
export const hasText = note => Boolean(note.body.trim());
export function letterReadiness({notes, main}) {
  const filled = notes.filter(hasText).length;
  const hasMain = Boolean(main?.enabled && hasText(main));
  return {filled, hasMain, ready:hasMain || filled >= minLetters};
}
export const nextToy = notes => placement.find(toy => notes.every(note=>note.toy!==toy));
export const newNote = (toy, position) => ({
  id:Array.from(crypto.getRandomValues(new Uint32Array(4)),value=>value.toString(16).padStart(8,'0')).join(''),
  toy, title:'', body:'', position,
});
export const emptyLetters = () => ({
  notes:placement.slice(0,minLetters).map(newNote),
  main:{enabled:false,title:'',body:''},
});

export function sharedLetters(model) {
  const content = ({title,body}) => ({
    title:title.trim(), paragraphs:body.trim().split(/\n[\t ]*\n+/),
  });
  return {
    letters:model.notes.filter(hasText).map(note => [note.toy,content(note)]).sort((a,b)=>a[0]-b[0]),
    main:model.main?.enabled && hasText(model.main) ? content(model.main) : null,
  };
}
