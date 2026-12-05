import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import family from '../src/family.mjs';
import {familyOptions,familyLabel} from '../public/assets/gallery-family.mjs';
import {PHOTO_LABELS,photoLabelName} from '../public/assets/photo-labels-catalog.mjs';
import * as labelCatalog from '../public/assets/photo-labels-catalog.mjs';

const rosterSource=await readFile(new URL('../public/assets/people-roster.js',import.meta.url),'utf8');
const source=(await readFile(new URL('../public/assets/gallery-filter.js',import.meta.url),'utf8')).replace(/^import[^\n]+\n/gm,'');
function fixture(english=false){
 const nodes=new Map(),handlers=new Map(),requests=[],registered=[],opened=[];let query={filter:'all',query:'',person:'',unit:''};
 class Node{
  constructor(){this.innerHTML='';this.value='';this.dataset={};this.handlers=new Map();this.attributes=new Map();this.children=new Map();this.classList={toggle(){}};}
  addEventListener(name,callback){this.handlers.set(name,callback);}
  setAttribute(name,value){this.attributes.set(name,value);}
  getAttribute(name){return this.attributes.get(name);}
  focus(){this.focused=true;}
  querySelector(selector){if(!this.children.has(selector))this.children.set(selector,new Node());return this.children.get(selector);}
  querySelectorAll(){return [];}
 }
 const get=id=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);};
 const collection={items:[],count:0,pagination:{person:'',unit:'',query:''}};
 const window={FAMILY_DATA:family,addEventListener(){},FamilyI18n:{isEnglish:english,locale:english?'en-US':'he',personName:p=>english?p.nameEn||p.name:p.name,searchNames:p=>[p.name,p.nameEn,...(family.people[p.id]?.aliases||[])].filter(Boolean).join(' '),fetch:async path=>{requests.push(path);return Response.json({people:Object.values(family.people).filter(p=>!p.placeholder)});}},FamilyPortal:{getCollection:()=>collection,galleryQuery:()=>({...query}),refineGallery:value=>{query={...query,...value};collection.pagination={...query};window.FamilyGalleryFilter.render();}}};
 window.FamilyMedia={register:(scope,items,options)=>registered.push({scope,items,options}),openFrom:(scope,id)=>opened.push({scope,id})};
 const document={readyState:'complete',getElementById:get,addEventListener:(name,callback)=>{if(!handlers.has(name))handlers.set(name,[]);handlers.get(name).push(callback);}};
 const context=vm.createContext({...labelCatalog,window,document,familyOptions,familyLabel,URLSearchParams});vm.runInContext(rosterSource,context);vm.runInContext(source,context);
 const change=(kind,id,checked)=>get('galleryFilterPanel').handlers.get('change')({target:{dataset:{[{person:'galleryPerson',family:'galleryFamily',label:'galleryLabel'}[kind]]:id},checked}});
 return {window,get,change,requests,registered,opened,collection,preview(id){for(const fn of handlers.get('click')||[])fn({target:{closest:selector=>selector==='[data-gallery-preview]'?{dataset:{galleryPreview:id}}:null}});},query:()=>query,async open(){await get('galleryFilterToggle').handlers.get('click')();},moreLabels(){get('galleryMoreLabelsToggle').handlers.get('click')();},searchLabels(text){get('galleryLabelSearch').value=text;get('galleryLabelSearch').handlers.get('input')();},search(text){get('galleryPersonSearch').value=text;get('galleryPersonSearch').handlers.get('input')();},reset(){get('clearGalleryFilter').handlers.get('click')();}};
}
for(const english of [false,true])test('album labels stay behind More labels and searching or collapsing keeps the active filter '+english,async()=>{
 const basmat=labelCatalog.photoLabelFromName('בשמת 88'),floral=labelCatalog.photoLabelFromName('אלבום פרחוני קהא');labelCatalog.rememberPhotoLabels([basmat,floral]);
 const f=fixture(english);await f.open();
 assert.equal((f.get('galleryLabelFilter').innerHTML.match(/type="checkbox"/g)||[]).length,PHOTO_LABELS.length);
 assert.doesNotMatch(f.get('galleryLabelFilter').innerHTML,/בשמת|פרחוני/);assert.equal(f.get('galleryMoreLabels').hidden,true);
 f.moreLabels();assert.equal(f.get('galleryMoreLabels').hidden,false);assert.equal(f.get('galleryMoreLabelsToggle').getAttribute('aria-expanded'),'true');assert.equal(f.get('galleryLabelSearch').focused,true);
 assert.match(f.get('galleryMoreLabelFilter').innerHTML,/בשמת 88/);assert.match(f.get('galleryMoreLabelFilter').innerHTML,/אלבום פרחוני קהא/);
 f.searchLabels('בּשמת');assert.match(f.get('galleryMoreLabelFilter').innerHTML,/בשמת 88/);assert.doesNotMatch(f.get('galleryMoreLabelFilter').innerHTML,/אלבום פרחוני קהא/);
 f.change('label',basmat,true);f.change('person','yona',true);assert.equal(f.query().labels,basmat);assert.equal(f.query().person,'yona');
 f.searchLabels('אין תגית כזאת');assert.match(f.get('galleryMoreLabelFilter').innerHTML,english?/No matches found/:/לא נמצאו התאמות/);assert.equal(f.query().labels,basmat);
 f.searchLabels('');assert.ok(f.get('galleryMoreLabelFilter').innerHTML.includes('data-gallery-label="'+basmat+'" checked'));
 f.moreLabels();assert.equal(f.get('galleryMoreLabels').hidden,true);assert.equal(f.query().labels,basmat);
 f.reset();assert.equal(f.query().labels,'');assert.equal(f.get('galleryLabelSearch').value,'');assert.equal(f.get('galleryMoreLabels').hidden,true);assert.doesNotMatch(f.get('galleryMoreLabelFilter').innerHTML,/ checked/);
});
for(const english of [false,true])test('checkboxes keep independent people and family selections through search, removal and reset '+(english?'English':'Hebrew'),async()=>{
 const f=fixture(english);await f.open();
 assert.equal(f.get('clearGalleryFilter').hidden,true);
 assert.match(f.get('galleryPersonFilter').innerHTML,/type="checkbox"/);
 assert.match(f.get('galleryFamily4').innerHTML,english?/Family of Matan Gandelman/:/המשפחה של מתן גנדלמן/);
 for(const id of ['u-roi','u-naama','u-yarden'])assert.ok(![2,3,4].some(g=>f.get('galleryFamily'+g).innerHTML.includes('data-gallery-family="'+id+'"')));
 f.change('person','yona',true);f.change('person','ruti',true);
 assert.equal(f.get('clearGalleryFilter').hidden,false);
 f.change('family','u-matan-g',true);f.change('family','u-moran',true);f.change('family','u-becker',true);
 assert.equal(f.query().person,'ruti,yona');assert.equal(f.query().unit,'u-becker,u-matan-g,u-moran');
 assert.equal(f.get('galleryPeopleChoiceCount').textContent,'(2)');
 for(const generation of [2,3,4])assert.equal(f.get('galleryFamily'+generation+'ChoiceCount').textContent,'(1)');
 f.search(english?'Eldad':'אלדד');
 const html=f.get('galleryPersonFilter').innerHTML;
 assert.match(html,/data-gallery-person="eldad"/);assert.match(html,/data-gallery-person="yona" checked/);assert.match(html,/data-gallery-person="ruti" checked/);
 f.change('person','eldad',true);f.change('person','yona',false);f.change('family','u-moran',false);
 assert.equal(f.query().person,'eldad,ruti');assert.equal(f.query().unit,'u-becker,u-matan-g');
 assert.equal(f.get('galleryFamily3ChoiceCount').textContent,'');
 f.reset();assert.equal(f.query().person,'');assert.equal(f.query().unit,'');
 assert.equal(f.get('clearGalleryFilter').hidden,true);
 f.change('family','u-moran',true);assert.equal(f.get('clearGalleryFilter').hidden,false);f.change('family','u-moran',false);assert.equal(f.get('clearGalleryFilter').hidden,true);
 for(const id of ['galleryPersonFilter','galleryFamily2','galleryFamily3','galleryFamily4'])assert.doesNotMatch(f.get(id).innerHTML,/ checked/);
 assert.equal(f.get('galleryPersonSearch').value,'');
 f.change('person','ruti',true);f.get('galleryPeopleChoices').open=true;f.get('galleryFamily2Choices').open=true;await f.open();assert.equal(f.query().person,'');assert.equal(f.get('galleryFilterPanel').hidden,true);
 assert.equal(f.get('galleryPeopleChoices').open,false);assert.equal(f.get('galleryFamily2Choices').open,false);assert.equal(f.get('galleryPeopleChoiceCount').textContent,'');
});
test('photo-label filters combine with people, keep their checked state and reset with the other criteria',async()=>{
 const f=fixture();await f.open();assert.match(f.get('galleryLabelFilter').innerHTML,/בר\/בת מצווה/);f.change('person','yona',true);f.change('label','holidays',true);f.change('label','birthdays',true);
 assert.equal(f.query().labels,'birthdays,holidays');assert.equal(f.query().person,'yona');assert.equal(f.get('galleryLabelChoiceCount').textContent,'(2)');
 f.change('label','birthdays',false);assert.equal(f.query().labels,'holidays');f.change('person','yona',false);assert.equal(f.get('clearGalleryFilter').hidden,false);f.reset();assert.equal(f.query().labels,'');assert.equal(f.get('galleryLabelChoiceCount').textContent,'');assert.doesNotMatch(f.get('galleryLabelFilter').innerHTML,/ checked/);
});
test('opening the filtered gallery replaces a stale album with matching photos and preserves filtered pagination',async()=>{
 const f=fixture();await f.open();f.change('label','black-and-white',true);f.change('person','yona',true);
 f.collection.items=[{id:'matching-a'},{id:'matching-b'}];f.collection.count=103;
 f.collection.pagination={...f.query(),page:1,size:100,total:103,pages:2};f.window.FamilyGalleryFilter.render();
 f.preview('matching-b');assert.equal(f.registered.length,1);assert.equal(f.registered[0].scope,'gallery');
 assert.deepEqual(f.registered[0].items.map(item=>item.id),['matching-a','matching-b']);
 assert.equal(f.registered[0].options.pagination.labels,'black-and-white');assert.equal(f.registered[0].options.pagination.person,'yona');assert.equal(f.registered[0].options.pagination.pages,2);
 assert.deepEqual(f.opened,[{scope:'gallery',id:'matching-b'}]);
 f.preview('outside-the-filter');assert.equal(f.opened.length,1);
 f.collection.pagination.labels='holidays';f.window.FamilyGalleryFilter.render();f.preview('matching-a');assert.equal(f.opened.length,1,'A pending filter response cannot open the previous album');
});

for(const english of [false,true])test('person filter resolves both Tedi nicknames to Tidhar Fish '+english,async()=>{
 const f=fixture(english);await f.open();for(const query of ['טדי','תדי','טדי פיש','תדי פיש']){f.search(query);assert.match(f.get('galleryPersonFilter').innerHTML,/tidhar/);}
});
