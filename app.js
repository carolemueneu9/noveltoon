(() => {
  'use strict';
  const DB_NAME = 'noveltoon-local';
  const STORE = 'projects';
  let currentProjectId = null;
  let selectedFile = null;
  const $ = (id) => document.getElementById(id);
  const escapeHTML = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,8);
  const dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, {keyPath:'id'});
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  async function allProjects(){const db=await dbPromise;return new Promise((res,rej)=>{const r=db.transaction(STORE).objectStore(STORE).getAll();r.onsuccess=()=>res(r.result||[]);r.onerror=()=>rej(r.error);});}
  async function saveProject(p){const db=await dbPromise;return new Promise((res,rej)=>{const r=db.transaction(STORE,'readwrite').objectStore(STORE).put(p);r.onsuccess=()=>res();r.onerror=()=>rej(r.error);});}
  async function getProject(id){const db=await dbPromise;return new Promise((res,rej)=>{const r=db.transaction(STORE).objectStore(STORE).get(id);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
  async function deleteProject(id){const db=await dbPromise;return new Promise((res,rej)=>{const r=db.transaction(STORE,'readwrite').objectStore(STORE).delete(id);r.onsuccess=()=>res();r.onerror=()=>rej(r.error);});}
  function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2600);}
  function showView(name){document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+name));document.querySelectorAll('.nav-link').forEach(v=>v.classList.toggle('active',v.dataset.view===name));window.scrollTo(0,0);}
  document.addEventListener('click',e=>{const go=e.target.closest('[data-go]');if(go)showView(go.dataset.go);const nav=e.target.closest('[data-view]');if(nav)showView(nav.dataset.view);});
  $('novel-file').addEventListener('change',e=>{selectedFile=e.target.files[0]||null;$('file-name').textContent=selectedFile?selectedFile.name+' · '+formatBytes(selectedFile.size):'';validateImport();});
  $('novel-title').addEventListener('input',validateImport);
  function validateImport(){$('import-button').disabled=!(selectedFile&&$('novel-title').value.trim());$('import-error').textContent='';}
  function formatBytes(n){if(n<1024)return n+' o';if(n<1048576)return (n/1024).toFixed(1)+' Ko';return (n/1048576).toFixed(1)+' Mo';}
  async function extractText(file){
    const ext=file.name.toLowerCase().split('.').pop();
    if(ext==='txt')return await file.text();
    if(ext==='epub'){
      if(!window.JSZip)throw new Error('Le lecteur EPUB ne s’est pas chargé. Vérifie ta connexion puis actualise la page.');
      const zip=await JSZip.loadAsync(file);const container=zip.file('META-INF/container.xml');if(!container)throw new Error('Ce fichier EPUB ne contient pas de structure valide.');
      const xml=new DOMParser().parseFromString(await container.async('text'),'application/xml');
      const opfPath=xml.querySelector('rootfile')?.getAttribute('full-path');if(!opfPath||!zip.file(opfPath))throw new Error('Impossible de trouver le contenu du livre EPUB.');
      const opf=new DOMParser().parseFromString(await zip.file(opfPath).async('text'),'application/xml');
      const base=opfPath.split('/').slice(0,-1).join('/');const manifest={};
      opf.querySelectorAll('manifest item').forEach(i=>manifest[i.getAttribute('id')]=i.getAttribute('href'));
      const spine=[...opf.querySelectorAll('spine itemref')].map(i=>manifest[i.getAttribute('idref')]).filter(Boolean);
      const parts=[];
      for(const href of spine){const path=(base?base+'/':'')+decodeURIComponent(href).replace(/^\/+/, '');const entry=zip.file(path);if(!entry)continue;const doc=new DOMParser().parseFromString(await entry.async('text'),'text/html');doc.querySelectorAll('script,style,svg,nav').forEach(n=>n.remove());parts.push(doc.body?.textContent||doc.documentElement.textContent||'');}
      return parts.join('\n\n').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n');
    }
    if(ext==='pdf'){
      const pdfjs=await import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs';
      const data=new Uint8Array(await file.arrayBuffer());const pdf=await pdfjs.getDocument({data}).promise;let out='';
      for(let i=1;i<=pdf.numPages;i++){const page=await pdf.getPage(i);const content=await page.getTextContent();out+=content.items.map(x=>x.str).join(' ')+'\n\n';}
      if(out.trim().length<80)throw new Error('Ce PDF semble être un scan sans texte sélectionnable. La reconnaissance OCR n’est pas encore intégrée.');
      return out;
    }
    throw new Error('Format non pris en charge. Choisis un fichier TXT, EPUB ou PDF.');
  }
  function cleanText(text){return text.replace(/\r/g,'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/\n[ \t]+/g,'\n').trim();}
  const CHAPTER_TARGET_WORDS = 1200;
  function splitOversizedParagraph(paragraph, limit){
    const words=paragraph.trim().split(/\s+/);
    if(words.length<=limit)return [paragraph.trim()];
    const sentences=sentenceSplit(paragraph);const parts=[];let bucket=[],count=0;
    sentences.forEach(sentence=>{const n=sentence.split(/\s+/).filter(Boolean).length;if(count+n>limit&&count>0){parts.push(bucket.join(' '));bucket=[];count=0;}bucket.push(sentence);count+=n;});
    if(bucket.length)parts.push(bucket.join(' '));
    return parts;
  }
  function autoSegmentChapters(text,target=CHAPTER_TARGET_WORDS){
    const rawParagraphs=text.split(/\n\s*\n+/).map(p=>p.trim()).filter(Boolean);
    const paragraphs=rawParagraphs.flatMap(p=>splitOversizedParagraph(p,target));
    const chapters=[];let bucket=[],count=0;
    const flush=()=>{if(!bucket.length)return;chapters.push({title:'Chapitre '+(chapters.length+1),text:bucket.join('\n\n'),estimated:true,wordCount:count});bucket=[];count=0;};
    paragraphs.forEach((paragraph,index)=>{
      const n=paragraph.split(/\s+/).filter(Boolean).length;
      const nextCount=count+n;
      // Une coupure est placée à la fin d'un paragraphe, jamais au milieu d'une phrase.
      // Les séparateurs de scène et les paragraphes de transition servent de points d'arrêt naturels.
      if(count>0 && nextCount>target && (Math.abs(count-target)<=Math.abs(nextCount-target)||count>=target*0.78))flush();
      bucket.push(paragraph);count+=n;
      if(count>=target*1.35)flush();
    });
    flush();
    return chapters;
  }
  function splitChapters(text){
    const lines=text.split('\n');const starts=[];
    const re=/^\s*(?:(?:chapitre|chapter|ch\.)\s+(?:[\dIVXLC]+|premier|première|[a-z]+)(?:\s*[:.—-].*)?|(?:prologue|épilogue|epilogue)\s*)$/i;
    lines.forEach((line,i)=>{if(re.test(line.trim())&&line.trim().length<100)starts.push(i);});
    if(starts.length>=2){
      if(starts[0]>0)starts.unshift(0);
      return starts.map((start,i)=>({title:lines[start].trim()||'Partie '+(i+1),text:lines.slice(start+(re.test(lines[start].trim())?1:0),starts[i+1]??lines.length).join('\n').trim(),estimated:false})).filter(c=>c.text.length>0);
    }
    // Sans titres explicites (ou avec un seul bloc), proposer une structure automatique.
    return autoSegmentChapters(text);
  }
  function sentenceSplit(text){return (text.match(/[^.!?…]+(?:[.!?…]+|$)/g)||[text]).map(s=>s.trim()).filter(Boolean);}
  function makeScenes(chapters){
    const scenes=[];
    const targetWords=420, minWords=170, maxWords=650;
    const separator=/^(?:\*\s*){3,}$|^(?:[-_—]\s*){3,}$|^[✦◇◆※•·]{2,}$/;
    const transition=/^(?:le lendemain|le surlendemain|quelques (?:minutes|heures|jours|semaines) plus tard|plus tard|pendant ce temps|au même moment|à cet instant|de son côté|ailleurs|au même instant|the next (?:day|morning)|later that day|meanwhile|at the same time|hours later|days later)\b/i;
    function wordCount(value){return value.split(/\s+/).filter(Boolean).length;}
    function splitLongParagraph(value){
      if(wordCount(value)<=maxWords)return [value];
      const sentences=sentenceSplit(value),parts=[];let current=[],count=0;
      sentences.forEach(sentence=>{const n=wordCount(sentence);if(count+n>targetWords&&count>=minWords){parts.push(current.join(' '));current=[];count=0;}current.push(sentence);count+=n;});
      if(current.length)parts.push(current.join(' '));
      return parts;
    }
    chapters.forEach((ch,ci)=>{
      const paras=ch.text.split(/\n\s*\n+/).map(x=>x.trim()).filter(Boolean);
      let bucket=[],words=0,nextReason='Début du chapitre';
      const flush=()=>{
        if(!bucket.length)return;
        const body=bucket.join('\n\n');
        scenes.push({id:uid(),chapter:ch.title,chapterIndex:ci+1,title:'Scène '+(scenes.length+1),summary:sentenceSplit(body).slice(0,2).join(' '),text:body,wordCount:words,boundaryReason:nextReason,panels:makePanels(body)});
        bucket=[];words=0;
      };
      paras.forEach(raw=>{
        if(separator.test(raw)){if(words>=minWords)flush();nextReason='Séparateur présent dans le manuscrit';return;}
        splitLongParagraph(raw).forEach(p=>{
          const n=wordCount(p),startsWithTransition=transition.test(p);
          if(bucket.length&&((startsWithTransition&&words>=minWords)||(words>=targetWords&&words+n>targetWords)||(words+n>maxWords))){
            flush();
            nextReason=startsWithTransition?'Transition temporelle ou narrative repérée':'Nouvelle unité de lecture proposée selon la longueur';
          }
          bucket.push(p);words+=n;
        });
      });
      flush();
    });
    return scenes;
  }
  function makePanels(text){
    const sentences=sentenceSplit(text);const chunks=[];for(let i=0;i<sentences.length;i+=2)chunks.push(sentences.slice(i,i+2).join(' '));
    return chunks.slice(0,10).map((s,i)=>({number:i+1,description:s,visual:i===0?'Plan d’établissement : situer le lieu et l’atmosphère.':i%3===0?'Plan rapproché sur le personnage et son émotion.':'Plan moyen : montrer l’action et la réaction.'}));
  }
  function findCharacters(text){
    // Détection prudente d'entités nommées : les majuscules seules ne suffisent jamais.
    const norm = s => s.toLocaleLowerCase('fr').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const ignored = new Set(('c|cest|cetait|ce|cet|cette|ces|celui|celle|ceux|celles|aussi|ainsi|alors|apres|avant|avec|au|aux|bien|car|cependant|comme|dans|donc|en|enfin|ensuite|et|jamais|lorsque|mais|meme|moins|neanmoins|or|ou|par|parce|pendant|plus|pour|pourtant|puis|quand|que|quel|quelle|quels|quelles|qui|sans|selon|si|sinon|toutefois|toutes|tous|tres|un|une|des|les|le|la|il|ils|elle|elles|on|nous|vous|je|voici|voila|sur|quant|comment|dailleurs|d\'ailleurs|ailleurs|est|sont|sera|serait|avait|avaient|fait|faire|peut|doit|doivent|tout|toute|toutefois|premier|premiere|second|seconde|chapitre|prologue|epilogue').split('|'));
    const generic = new Set(('etat|etats|eglise|grece|royaume|empire|republique|principaute|principautes|ville|villes|pays|region|regions|province|provinces|continent|asie|europe|afrique|amerique|italie|france|espagne|allemagne|angleterre|rome|milan|naples|toscane|romagne|territoire|territoires|peuple|peuples|nation|nations|armee|armees|troupes|guerre|paix|fortune|vertu|pouvoir|pouvoirs|gouvernement|gouvernements|senat|cour|couronne|papauté|papauté|cardinal|cardinaux|francais|francaise|italiens|italien|espagnols|espagnol|etranger|etrangers|chretien|chretiente|hommes|homme|femme|femmes|famille|familles|maison|maisons|dynastie|dynasties|clan|clans|partisans|membres|heritiers|ancetres').split('|'));
    const title = /\b(?:roi|reine|prince|princesse|duc|duchesse|comte|comtesse|baron|seigneur|chevalier|empereur|imperatrice|pape|cardinal|president|ministre|general|capitaine|soldat|detective|inspecteur|docteur|medecin|professeur|monsieur|madame|messire|sir|king|queen|duke|emperor|president|doctor|captain|detective)\s+(?:d['’]|de|du|des|la|le)?\s*$/i;
    const roleAfter = /^\s*(?:[,;—-]\s*)?(?:roi|reine|prince|princesse|duc|duchesse|comte|comtesse|empereur|pape|cardinal|general|ministre|fils|fille|frere|soeur|pere|mere|auteur|historien|roi|reine)\b/i;
    const humanVerb = /\b(?:dit|disait|repondit|demanda|cria|murmura|ajouta|declara|ordonna|ecrivit|pensa|regarda|observa|rencontra|suivit|appela|aida|attaqua|defendit|gouverna|regna|naquit|mourut|succeda|partit|arriva|entra|sortit|sourit|pleura|vint|alla|said|replied|asked|shouted|whispered|declared|ordered|thought|looked|met|followed|called|helped|attacked|ruled|died|arrived|entered|left|smiled|walked|conquit|conquiert|imitait|imitera|devint|deviennent|était|fut|sera)\b/i;
    const personPronoun = /^\s*(?:,?\s*)(?:qui|lequel|laquelle|dont|il|elle|ils|elles|lui|ce dernier|celle-ci|celui-ci)\b/i;
    const placeBefore = /\b(?:à|a|au|aux|en|dans|vers|depuis|de|du|des|from|in|into|at|to|near)\s*$/i;
    const familyBefore = /\b(?:famille|maison|dynastie|clan|lignée|descendance|ancêtres|héritiers|family|house|dynasty|lineage|ancestors|heirs)\s+(?:de|du|des|d['’]|of)\s*$/i;
    const groupBefore = /\b(?:les|des|aux|the)\s*$/i;
    // Un nom composé avec trait d'union reste une seule entité (Marc-Aurèle, Saint-Pierre-ès-liens).
    const pattern = /[A-ZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜ][\p{L}’'-]{1,}(?:(?:\s+(?:d['’]|de|du|des|la|le|di|da|del|van|von|of)\s+|\s+)[A-ZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜ][\p{L}’'-]{1,}){0,3}/gu;
    const candidates = new Map();
    for(const sentence of sentenceSplit(text)){
      for(const match of sentence.matchAll(pattern)){
        const name=match[0].replace(/\s+/g,' ').trim();
        const words=name.split(/\s+/);
        const first=norm(words[0].replace(/[-’'].*/,''));
        const normalizedWhole=norm(name).replace(/\s+/g,' ').trim();
        if(['d ailleurs','d abord','d accord','d apres','d autant'].includes(normalizedWhole)) continue;
        const key=norm(name);
        if(ignored.has(first)||generic.has(first)||name.length<3) continue;
        // Les titres de chapitres et les mots ordinaires en tête de phrase sont écartés.
        const before=sentence.slice(Math.max(0,match.index-55),match.index);
        const after=sentence.slice(match.index+name.length,match.index+name.length+75);
        const immediateTitle=title.test(before.slice(-45));
        const role=roleAfter.test(after);
        const verbNear=humanVerb.test(after.slice(0,48)) || humanVerb.test(before.slice(-35));
        const pronoun=personPronoun.test(after);
        const family=familyBefore.test(before);
        const geographic=placeBefore.test(before.slice(-35));
        if(geographic&&!immediateTitle&&!role) continue;
        if(!candidates.has(key)) candidates.set(key,{name,count:0,personScore:0,group:family||groupBefore.test(before),evidence:[]});
        const item=candidates.get(key);
        item.count++;
        if(immediateTitle||role||verbNear||pronoun)item.personScore++;
        if(family||groupBefore.test(before))item.group=true;
        if(item.evidence.length<3&&!item.evidence.includes(sentence))item.evidence.push(sentence.slice(0,320));
      }
    }
    const results=[...candidates.values()].map(item=>{
      const isPerson=item.personScore>0;
      const isGroup=item.group&&!isPerson;
      return {
        name:item.name,count:item.count,
        type:isGroup?'Famille ou groupe':isPerson?'Personne possible':'Entité à vérifier',
        status:isGroup?'Famille ou groupe':item.personScore>=2?'Personne probable':'À vérifier',
        confidence:item.personScore>=3?'Élevée':item.personScore>=1?'Moyenne':'Faible',
        evidence:item.evidence,
        description:isGroup?'Le nom apparaît dans un contexte familial ou collectif.':item.personScore>=2?'Plusieurs indices de personne (titre, fonction ou action) ont été repérés.':item.personScore===1?'Un indice humain local a été repéré ; vérification nécessaire.':'Nom propre possible, mais aucun indice suffisant ne permet de conclure qu’il s’agit d’une personne.'
      };
    }).filter(x=>x.type!=='Entité à vérifier'||x.count>=2)
      .sort((a,b)=>(a.status==='Personne probable'?0:a.type==='Famille ou groupe'?1:2)-(b.status==='Personne probable'?0:b.type==='Famille ou groupe'?1:2)||b.count-a.count)
      .slice(0,60);
    return results;
  }
  function analyze(text,chapters){
    const scenes=makeScenes(chapters);const words=text.trim().split(/\s+/).filter(Boolean).length;
    const dialogue=(text.match(/[«“"][^»”"]{2,}[»”"]/g)||[]).length;
    return {wordCount:words,chapterCount:chapters.length,sceneCount:scenes.length,dialogueCount:dialogue,characters:findCharacters(text),scenes};
  }
  $('import-button').addEventListener('click',async()=>{
    if(!selectedFile)return;const btn=$('import-button');btn.disabled=true;btn.textContent='Lecture et analyse du roman…';$('import-error').textContent='';
    try{
      const raw=await extractText(selectedFile);const text=cleanText(raw);if(text.length<80)throw new Error('Le fichier contient trop peu de texte exploitable.');
      const chapters=splitChapters(text);const analysis=analyze(text,chapters);analysis.internalRelations=characterRelationSuggestions({sourceText:text,analysis});analysis.chapterTargetWords=CHAPTER_TARGET_WORDS;analysis.chapterCountEstimated=chapters.some(c=>c.estimated);
      const project={id:uid(),title:$('novel-title').value.trim(),fileName:selectedFile.name,fileSize:selectedFile.size,style:$('art-style').value,mode:$('adaptation-mode').value,createdAt:new Date().toISOString(),sourceText:text,chapters,analysis};
      await saveProject(project);currentProjectId=project.id;selectedFile=null;$('novel-file').value='';$('file-name').textContent='';$('novel-title').value='';validateImport();await renderLibrary();await openStudio(project.id);toast('Roman importé et analysé sur cet appareil.');
    }catch(err){$('import-error').textContent=err.message||'Une erreur est survenue pendant l’import.';}
    finally{btn.disabled=false;btn.innerHTML='Importer et analyser le roman <span>→</span>';validateImport();}
  });
  async function renderLibrary(){
    const projects=(await allProjects()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));$('project-count').textContent=projects.length;$('empty-state').style.display=projects.length?'none':'block';
    $('project-list').innerHTML=projects.map(p=>'<article class="project-card" data-project="'+escapeHTML(p.id)+'" tabindex="0" aria-label="Ouvrir '+escapeHTML(p.title)+'"><div class="project-symbol">✧</div><h3>'+escapeHTML(p.title)+'</h3><p>'+escapeHTML(p.style)+' · '+p.analysis.chapterCount+' chapitre(s) · '+p.analysis.sceneCount+' scène(s)</p><p style="margin-top:12px">'+new Date(p.createdAt).toLocaleDateString('fr-FR')+' · '+escapeHTML(p.fileName)+'</p><div class="project-delete" aria-hidden="true"><button type="button" class="delete-trigger">Supprimer le projet</button><div class="delete-confirm"><span>Supprimer définitivement ce projet ?</span><button type="button" class="delete-cancel">Annuler</button><button type="button" class="delete-confirm-button">Confirmer</button></div></div></article>').join('');
    document.querySelectorAll('[data-project]').forEach(el=>{
      let holdTimer=null,held=false;
      const reveal=()=>{el.classList.add('delete-revealed');const panel=el.querySelector('.project-delete');panel?.setAttribute('aria-hidden','false');};
      const cancelHold=()=>{if(holdTimer){clearTimeout(holdTimer);holdTimer=null;}};
      const startHold=e=>{if(e.target.closest('button'))return;held=false;cancelHold();holdTimer=setTimeout(()=>{held=true;reveal();},520);};
      el.addEventListener('pointerdown',startHold);
      el.addEventListener('touchstart',startHold,{passive:true});
      ['pointerup','pointerleave','pointercancel','touchend','touchcancel'].forEach(type=>el.addEventListener(type,cancelHold,{passive:true}));
      el.addEventListener('contextmenu',e=>{e.preventDefault();cancelHold();reveal();held=true;});
      el.addEventListener('selectstart',e=>e.preventDefault());
      el.addEventListener('click',e=>{
        if(e.target.closest('button'))return;
        if(held){e.preventDefault();e.stopPropagation();held=false;return;}
        if(!el.classList.contains('delete-revealed'))openStudio(el.dataset.project);
      });
      el.addEventListener('keydown',e=>{if(e.key==='Enter'&&!el.classList.contains('delete-revealed'))openStudio(el.dataset.project);if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();reveal();}});
      el.querySelector('.delete-trigger').addEventListener('click',e=>{e.stopPropagation();el.classList.add('delete-confirming');});
      el.querySelector('.delete-cancel').addEventListener('click',e=>{e.stopPropagation();el.classList.remove('delete-confirming');});
      el.querySelector('.delete-confirm-button').addEventListener('click',async e=>{
        e.stopPropagation();const id=el.dataset.project;const title=el.querySelector('h3')?.textContent||'Projet';
        const button=e.currentTarget;button.disabled=true;button.textContent='Suppression…';
        try{await deleteProject(id);if(currentProjectId===id)currentProjectId=null;await renderLibrary();toast('« '+title+' » a été supprimé.');}
        catch(error){button.disabled=false;button.textContent='Confirmer';toast('Impossible de supprimer ce projet.');}
      });
    });
  }
  function characterKey(name){
    return String(name||'').toLocaleLowerCase('fr').normalize('NFD')
      .replace(/[\u0300-\u036f]/g,'')
      .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  }
  function highlightCharacterName(text,name){
    const source=String(text??''),target=String(name??'');
    if(!target)return escapeHTML(source);
    // Surligne les mots distinctifs du nom, même si le candidat est composé.
    const particles=new Set(['de','du','des','la','le','les','d','l','van','von','di','da','del','of']);
    const tokens=[...new Set(target.split(/[^\p{L}\p{N}]+/u).filter(t=>t.length>1&&!particles.has(t.toLocaleLowerCase('fr'))))];
    if(!tokens.length)return escapeHTML(source);
    const lower=source.toLocaleLowerCase('fr'),ranges=[];
    const isWordChar=ch=>!!ch&&/[\p{L}\p{N}]/u.test(ch);
    for(const token of tokens){
      const needle=token.toLocaleLowerCase('fr');let from=0,index;
      while((index=lower.indexOf(needle,from))!==-1){
        const end=index+needle.length;
        if(!isWordChar(source[index-1])&&!isWordChar(source[end]))ranges.push([index,end]);
        from=end;
      }
    }
    ranges.sort((a,b)=>a[0]-b[0]||b[1]-a[1]);
    let out='',cursor=0;
    for(const [start,end] of ranges){
      if(start<cursor)continue;
      out+=escapeHTML(source.slice(cursor,start))+'<strong class="evidence-name">'+escapeHTML(source.slice(start,end))+'</strong>';
      cursor=end;
    }
    return out+escapeHTML(source.slice(cursor));
  }
  function characterRelationSuggestions(p){
    const chars=(p.analysis?.characters||[]).filter(c=>c.name&&c.name.length>1);
    const text=String(p.sourceText||'');
    const definitions=[
      {re:/\b(?:est\s+)?(?:le\s+)?fils\s+de\b/i,type:'child',label:'est le fils de'},
      {re:/\b(?:est\s+)?(?:la\s+)?fille\s+de\b/i,type:'child',label:'est la fille de'},
      {re:/\b(?:est\s+)?(?:le\s+)?pere\s+de\b/i,type:'parent',label:'est le père de'},
      {re:/\b(?:est\s+)?(?:la\s+)?mere\s+de\b/i,type:'parent',label:'est la mère de'},
      {re:/\b(?:est\s+)?(?:le\s+)?frere\s+de\b/i,type:'sibling',label:'est le frère de'},
      {re:/\b(?:est\s+)?(?:la\s+)?soeur\s+de\b/i,type:'sibling',label:'est la sœur de'},
      {re:/\b(?:est\s+)?(?:l['’])?epoux\s+de\b/i,type:'spouse',label:'est l’époux de'},
      {re:/\b(?:est\s+)?(?:l['’])?epouse\s+de\b/i,type:'spouse',label:'est l’épouse de'},
      {re:/\b(?:est\s+)?(?:le\s+)?mari\s+de\b/i,type:'spouse',label:'est le mari de'},
      {re:/\b(?:est\s+)?(?:la\s+)?femme\s+de\b/i,type:'spouse',label:'est la femme de'},
      {re:/\b(?:est\s+)?(?:un\s+)?allie(?:e)?\s+de\b/i,type:'ally',label:'est allié à'},
      {re:/\b(?:est\s+)?(?:un\s+)?ennemi(?:e)?\s+de\b/i,type:'enemy',label:'est ennemi de'},
      {re:/\b(?:est\s+)?(?:un\s+)?ami(?:e)?\s+de\b/i,type:'friend',label:'est ami de'},
      {re:/\b(?:est\s+)?(?:un\s+)?rival(?:e)?\s+de\b/i,type:'rival',label:'est rival de'},
      {re:/\b(?:est\s+)?(?:le\s+)?successeur\s+de\b/i,type:'successor',label:'succède à'},
      {re:/\b(?:egalement|aussi)\s+connu(?:e)?\s+sous\s+le\s+nom\s+de\b/i,type:'alias',label:'est également connu sous le nom de'},
      {re:/\b(?:egalement|aussi)\s+appele(?:e)?\b/i,type:'alias',label:'est également appelé'},
      {re:/\b(?:surnomme|surnommee|alias|autrement\s+appele)\b/i,type:'alias',label:'est surnommé'}
    ];
    const escapeRe=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const found=new Map();
    for(const sentence of sentenceSplit(text)){
      const occurrences=[];
      for(const c of chars){
        const re=new RegExp('(^|[^\\p{L}\\p{N}])('+escapeRe(c.name)+')(?=$|[^\\p{L}\\p{N}])','giu');
        let m;
        while((m=re.exec(sentence))!==null){
          const start=m.index+m[1].length;
          occurrences.push({key:characterKey(c.name),name:c.name,start,end:start+m[2].length});
          if(!m[0].length)re.lastIndex++;
        }
      }
      occurrences.sort((a,b)=>a.start-b.start||(b.end-b.start)-(a.end-a.start));
      const clean=[];
      for(const o of occurrences)if(!clean.some(x=>o.start<x.end&&o.end>x.start))clean.push(o);
      clean.sort((a,b)=>a.start-b.start);
      for(let i=0;i<clean.length-1;i++){
        const left=clean[i],right=clean[i+1];
        if(left.key===right.key)continue;
        const gap=sentence.slice(left.end,right.start).normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
        for(const def of definitions){
          if(!def.re.test(gap))continue;
          const source=def.type==='alias'?right:left;
          const target=def.type==='alias'?left:right;
          const id=[def.type,source.key,target.key].join('|');
          if(!found.has(id))found.set(id,{id,type:def.type,label:def.label,source:source.name,target:target.name,evidence:sentence.slice(0,420),count:0});
          found.get(id).count++;
          break;
        }
      }
    }
    return [...found.values()].sort((a,b)=>b.count-a.count).slice(0,80);
  }
  function extractCharacterProfile(p,c,index){
    const source=String(p.sourceText||'');
    const escaped=String(c.name||'').replace(/[.*+?^${}()|[\]\\]/g,ch=>'\\'+ch);
    const nameRe=new RegExp('(^|[^\\p{L}\\p{N}])'+escaped+'(?=$|[^\\p{L}\\p{N}])','iu');
    const sentences=sentenceSplit(source);
    const passages=[];
    const seenPassages=new Set();
    sentences.forEach((sentence,i)=>{
      if(!nameRe.test(sentence))return;
      if(!seenPassages.has(sentence)){passages.push(sentence);seenPassages.add(sentence);}
      for(let j=i+1;j<Math.min(sentences.length,i+3);j++){
        if(!/^\s*(?:il|elle|ils|elles|lui|ce dernier|cette dernière|celui-ci|celle-ci|ceux-ci|son|sa|ses)\b/i.test(sentences[j]))break;
        if(!seenPassages.has(sentences[j])){passages.push(sentences[j]);seenPassages.add(sentences[j]);}
      }
    });
    const groups={
      appearance:/(?:cheveux|chevelure|yeux|regard|visage|peau|teint|barbe|moustache|taille|grand|grande|petit|petite|corpulence|silhouette|blond|blonde|brun|brune|noir|noire|roux|rousse|pâle|pale|rides|cicatrice|cicatrices|hair|eyes|face|skin|beard|tall|short)\b/i,
      clothing:/(?:vêtu|vetu|habillé|habille|portait|porte|revêt|revet|tunique|robe|manteau|cape|armure|couronne|casque|épée|epee|habit|vêtement|vetement|costume|pourpre|soie|velours|wearing|dressed|armor|cloak|crown)\b/i,
      personality:/(?:courageux|courageuse|brave|cruel|cruelle|sage|prudent|prudente|ambitieux|ambitieuse|rusé|rusee|rusée|généreux|genereux|généreuse|genereuse|orgueilleux|orgueilleuse|faible|fort|forte|honnête|honnete|perfide|loyal|loyale|colérique|colerique|intelligent|intelligente|méfiant|mefiant|fearless|kind|cruel|wise|ambitious|cunning|proud|honest|loyal)\b/i,
      role:/(?:roi|reine|prince|princesse|duc|duchesse|comte|comtesse|empereur|impératrice|imperatrice|pape|cardinal|seigneur|chevalier|soldat|général|general|ministre|ambassadeur|ambassadrice|conseiller|conseillère|conseillere|marchand|marchande|serviteur|servante|fils|fille|père|pere|mère|mere|frère|frere|sœur|soeur|époux|epoux|épouse|epouse|king|queen|prince|duke|emperor|pope|general|minister)\b/i
    };
    const collect=(re)=>passages.filter(x=>re.test(x)).slice(0,5);
    const relations=(p.analysis?.internalRelations||[]).filter(r=>characterKey(r.source)===characterKey(c.name)||characterKey(r.target)===characterKey(c.name)).slice(0,12);
    return {
      key:'candidate-'+index,name:c.name,sourceIndex:index,updatedAt:new Date().toISOString(),
      portrait:p.analysis?.characterProfiles?.['candidate-'+index]?.portrait||null,
      portraitStatus:p.analysis?.characterProfiles?.['candidate-'+index]?.portraitStatus||'waiting-for-webtoon-generation',
      mentionCount:passages.length,
      appearance:collect(groups.appearance),
      clothing:collect(groups.clothing),
      personality:collect(groups.personality),
      role:collect(groups.role),
      general:passages.filter(x=>!Object.values(groups).some(re=>re.test(x))).slice(0,5),
      relations:relations.map(r=>({type:r.label,other:characterKey(r.source)===characterKey(c.name)?r.target:r.source,evidence:r.evidence})),
      note:'Informations extraites des passages du roman. Les éléments non mentionnés restent inconnus.'
    };
  }
  function refreshCharacterProfiles(p){
    p.analysis.characterProfiles=p.analysis.characterProfiles||{};
    const decisions=p.characterReview?.decisions||{};
    (p.analysis.characters||[]).forEach((c,index)=>{
      if(decisions['candidate-'+index]==='person'){
        const previous=p.analysis.characterProfiles['candidate-'+index]||{};
        p.analysis.characterProfiles['candidate-'+index]={...extractCharacterProfile(p,c,index),portrait:previous.portrait||null,portraitStatus:previous.portraitStatus||'waiting-for-webtoon-generation'};
      }
    });
    Object.keys(p.analysis.characterProfiles).forEach(key=>{if(decisions[key]!=='person')delete p.analysis.characterProfiles[key];});
  }
  function renderCharacterProfiles(p){
    refreshCharacterProfiles(p);
    const profiles=Object.values(p.analysis.characterProfiles||{});
    $('tab-profiles').innerHTML='<div class="profile-gallery-intro"><h3>Galerie des personnages</h3><p>Les portraits seront créés lors de la première génération du webtoon, puis réutilisés pour garder les personnages identiques d’une case à l’autre.</p></div>'+(profiles.length?'<div class="profile-gallery">'+profiles.map(profile=>{
      const portrait=profile.portrait?'<img class="profile-portrait-image" src="'+escapeHTML(profile.portrait)+'" alt="Portrait de '+escapeHTML(profile.name)+'">':'<div class="profile-portrait-placeholder"><span class="profile-silhouette" aria-hidden="true">♙</span><small>Portrait en attente</small></div>';
      return '<article class="profile-gallery-card">'+portrait+'<div class="profile-gallery-name">'+escapeHTML(profile.name)+'</div></article>';
    }).join('')+'</div>':'<div class="profile-gallery-empty">Les portraits apparaîtront ici dès que tu auras confirmé tes personnages.</div>');
  }
  function compressReferenceImage(file){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(new Error('Impossible de lire cette image.'));
      reader.onload=()=>{
        const image=new Image();
        image.onerror=()=>reject(new Error('Format d’image non pris en charge.'));
        image.onload=()=>{
          const max=1400,scale=Math.min(1,max/Math.max(image.width,image.height));
          const canvas=document.createElement('canvas');
          canvas.width=Math.max(1,Math.round(image.width*scale));
          canvas.height=Math.max(1,Math.round(image.height*scale));
          canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
          resolve({name:file.name,dataUrl:canvas.toDataURL('image/jpeg',0.82)});
        };
        image.src=reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  function artImagePreviews(images){
    return (images||[]).map((img,index)=>'<div class="art-reference-thumb"><img src="'+escapeHTML(img.dataUrl)+'" alt="'+escapeHTML(img.name||'Capture de référence')+'"><button type="button" data-remove-main-image="'+index+'" aria-label="Retirer cette capture">×</button></div>').join('');
  }
  function renderArtisticStudio(p){
    p.artDirection=p.artDirection||{mainReference:'',mainDescription:'',mainImages:[],secondary:[]};
    const a=p.artDirection;
    if(!Array.isArray(a.mainImages))a.mainImages=[];
    if(!Array.isArray(a.secondary))a.secondary=[];
    const renderSecondary=()=>a.secondary.map((item,index)=>'<section class="art-direction-card art-secondary-block"><div class="art-section-heading"><h3>Thème secondaire '+(index+1)+'</h3><button type="button" class="art-remove" data-remove-style="'+index+'" aria-label="Supprimer ce thème">×</button></div><label>Nom du thème ou de la référence</label><input type="text" data-secondary-field="name" data-index="'+index+'" maxlength="120" placeholder="Ex. Fight Class 3" value="'+escapeHTML(item.name||'')+'"><label>Quand l’utiliser / rendu souhaité</label><textarea rows="3" data-secondary-field="purpose" data-index="'+index+'" maxlength="500" placeholder="Ex. scènes de folie, tension, malaise…">'+escapeHTML(item.purpose||'')+'</textarea><label>Captures de référence</label><input class="art-file-input" type="file" accept="image/*" multiple data-secondary-images="'+index+'"><div class="art-reference-thumbs">'+(item.images||[]).map((img,imageIndex)=>'<span class="art-thumb-wrap"><img src="'+escapeHTML(img.dataUrl)+'" alt="Capture du thème secondaire '+(index+1)+'"><button type="button" data-remove-secondary-image="'+index+'" data-image-index="'+imageIndex+'" aria-label="Retirer cette capture">×</button></span>').join('')+'</div></section>').join('');
    $('tab-artistic').innerHTML=
      '<div class="art-studio-intro"><div class="eyebrow">IDENTITÉ VISUELLE DU WEBTOON</div><h2>Studio artistique</h2><p>Définis le style général, puis ajoute autant de thèmes secondaires que nécessaire. Chaque thème peut avoir ses propres descriptions et captures.</p></div>'+
      '<form id="art-direction-form" class="art-direction-form">'+
      '<section class="art-direction-card"><h3>Thème principal</h3><label for="art-main-reference">Webtoon ou référence (facultatif)</label><input id="art-main-reference" type="text" maxlength="120" placeholder="Ex. For Your Murder" value="'+escapeHTML(a.mainReference||'')+'"><label for="art-main-description">Ce que tu aimes dans ce rendu</label><textarea id="art-main-description" rows="4" maxlength="1600" placeholder="Ex. traits fins, personnages élégants, éclairage cinématographique…">'+escapeHTML(a.mainDescription||'')+'</textarea><label for="art-main-images">Captures d’écran de référence</label><input id="art-main-images" class="art-file-input" type="file" accept="image/*" multiple><p class="art-help">Ces images définissent le style général, pas l’identité d’un personnage en particulier.</p><div id="art-main-image-previews" class="art-reference-thumbs">'+artImagePreviews(a.mainImages)+'</div></section>'+
      '<div class="art-section-heading"><h3>Autres thèmes</h3><span>Ajoute-en autant que tu veux</span></div><div id="art-secondary-list">'+renderSecondary()+'</div><button type="button" class="secondary" id="art-add-style">＋ Ajouter un thème</button>'+
      '<div class="art-direction-actions"><button type="submit" class="primary">Enregistrer</button><span id="art-save-status" role="status">Tout sera enregistré en une seule fois.</span></div></form>'+
      '<div class="art-honesty-note"><strong>À savoir</strong><p>Les descriptions et captures sont conservées dans ce projet. Leur analyse automatique par le mini-chat visuel reste à construire. Aucun service payant ni aucune génération d’image n’est lancé ici.</p></div>';
    const syncMain=()=>{a.mainReference=$('art-main-reference').value.trim();a.mainDescription=$('art-main-description').value.trim();};
    const syncSecondary=()=>{document.querySelectorAll('[data-secondary-field]').forEach(input=>{const item=a.secondary[Number(input.dataset.index)];if(item)item[input.dataset.secondaryField]=input.value;});};
    $('art-main-images').addEventListener('change',async e=>{syncMain();try{const images=await Promise.all([...e.target.files].slice(0,12-a.mainImages.length).map(compressReferenceImage));a.mainImages=[...a.mainImages,...images].slice(0,12);$('art-main-image-previews').innerHTML=artImagePreviews(a.mainImages);e.target.value='';}catch(err){toast(err.message||'Erreur lors de l’ajout des captures.');}});
    $('art-main-image-previews').addEventListener('click',e=>{const btn=e.target.closest('[data-remove-main-image]');if(!btn)return;a.mainImages.splice(Number(btn.dataset.removeMainImage),1);$('art-main-image-previews').innerHTML=artImagePreviews(a.mainImages);});
    $('art-add-style').addEventListener('click',()=>{syncMain();syncSecondary();a.secondary.push({name:'',purpose:'',images:[]});$('art-secondary-list').innerHTML=renderSecondary();});
    $('art-secondary-list').addEventListener('input',e=>{const field=e.target.closest('[data-secondary-field]');if(!field)return;const item=a.secondary[Number(field.dataset.index)];if(item)item[field.dataset.secondaryField]=field.value;});
    $('art-secondary-list').addEventListener('change',async e=>{const input=e.target.closest('[data-secondary-images]');if(!input)return;const index=Number(input.dataset.secondaryImages),item=a.secondary[index];if(!item)return;try{const remaining=12-(item.images||[]).length;item.images=[...(item.images||[]),...await Promise.all([...input.files].slice(0,remaining).map(compressReferenceImage))].slice(0,12);const list=$('art-secondary-list');list.innerHTML=renderSecondary();}catch(err){toast(err.message||'Erreur lors de l’ajout des captures.');}});
    $('art-secondary-list').addEventListener('click',e=>{const remove=e.target.closest('[data-remove-style]');if(remove){a.secondary.splice(Number(remove.dataset.removeStyle),1);$('art-secondary-list').innerHTML=renderSecondary();return;}const image=e.target.closest('[data-remove-secondary-image]');if(image){const item=a.secondary[Number(image.dataset.removeSecondaryImage)];if(item){item.images.splice(Number(image.dataset.imageIndex),1);$('art-secondary-list').innerHTML=renderSecondary();}}});
    $('art-direction-form').addEventListener('submit',async e=>{e.preventDefault();syncMain();syncSecondary();try{await saveProject(p);$('art-save-status').textContent='Direction artistique enregistrée ✓';toast('Thème principal et thèmes secondaires enregistrés.');}catch(err){$('art-save-status').textContent='Erreur : enregistrement impossible.';toast('Impossible d’enregistrer le projet.');}});
  }
  function renderCharacterTab(p){
    p.characterReview=p.characterReview||{decisions:{},aliases:{},familyOf:{}};
    const review=p.characterReview;
    // Clés individuelles : deux fiches ne peuvent jamais partager le même choix.
    if(review.version!==4){review.decisions={};review.version=4;saveProject(p).catch(()=>{});}
    review.decisions=review.decisions||{};
    const chars=p.analysis.characters||[];
    const cards=chars.map((c,index)=>{
      const key='candidate-'+index;
      const decision=review.decisions[key]||'pending';
      const label=decision==='person'?'Personnage':decision==='place'?'Lieu':decision==='exclude'?'Exclu':'À vérifier';
      // Cherche une occurrence dans le texte intégral, jamais dans l'échantillon de preuve tronqué.
      const source=String(p.sourceText||'');
      const nameText=String(c.name||'').trim();
      const escapeRegExp=s=>s.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&');
      const occurrenceRe=new RegExp('(^|[^\\p{L}\\p{N}])('+escapeRegExp(nameText)+')(?=$|[^\\p{L}\\p{N}])','giu');
      const occurrence=occurrenceRe.exec(source);
      let shortEvidence='';
      if(occurrence){
        const nameStart=occurrence.index+occurrence[1].length;
        const nameEnd=nameStart+occurrence[2].length;
        const leftBoundary=Math.max(source.lastIndexOf('.',nameStart),source.lastIndexOf('!',nameStart),source.lastIndexOf('?',nameStart),source.lastIndexOf('…',nameStart),source.lastIndexOf('\n\n',nameStart))+1;
        const rightCandidates=['.','!','?','…','\n\n'].map(mark=>source.indexOf(mark,nameEnd)).filter(pos=>pos>=0);
        const rightBoundary=rightCandidates.length?Math.min(...rightCandidates)+1:source.length;
        const sentence=source.slice(leftBoundary,rightBoundary).replace(/\s+/g,' ').trim();
        const matches=[...sentence.matchAll(/\S+/gu)];
        const nameOffset=sentence.toLocaleLowerCase('fr').indexOf(nameText.toLocaleLowerCase('fr'));
        const firstNameWord=matches.findIndex(m=>m.index<=nameOffset&&m.index+m[0].length>nameOffset);
        const lastNameWord=matches.findIndex(m=>m.index<nameOffset+nameText.length&&m.index+m[0].length>=nameOffset+nameText.length);
        if(matches.length<=10) shortEvidence=sentence;
        else{
          const span=firstNameWord>=0&&lastNameWord>=firstNameWord?Math.min(10,lastNameWord-firstNameWord+1):1;
          let from=firstNameWord<0?0:Math.max(0,Math.min(firstNameWord-Math.floor((10-span)/2),matches.length-10));
          if(lastNameWord>=from+10)from=Math.min(firstNameWord,matches.length-10);
          shortEvidence=(from>0?'…':'')+matches.slice(from,from+10).map(m=>m[0]).join(' ')+(from+10<matches.length?'…':'');
        }
      }else{
        const fallback=(c.evidence||[])[0]||'';
        shortEvidence=sentenceSplit(fallback)[0]||fallback;
        const words=shortEvidence.match(/\S+/gu)||[];
        if(words.length>10)shortEvidence=words.slice(0,10).join(' ')+'…';
      }
      return '<article class="character review-card" data-character="'+escapeHTML(key)+'"><div class="review-title"><strong>'+escapeHTML(c.name)+'</strong><span class="review-state">'+label+'</span></div>'+(shortEvidence?'<p class="character-context">'+highlightCharacterName(shortEvidence,c.name)+'</p>':'')+'<div class="review-actions"><button type="button" data-review="person" aria-pressed="'+(decision==='person')+'" class="'+(decision==='person'?'selected':'')+'">Personnage</button><button type="button" data-review="place" aria-pressed="'+(decision==='place')+'" class="'+(decision==='place'?'selected':'')+'">Lieu</button><button type="button" data-review="exclude" aria-pressed="'+(decision==='exclude')+'" class="'+(decision==='exclude'?'selected':'')+'">Exclure</button></div></article>';
    }).join('');
    $('tab-characters').innerHTML='<div class="content-card"><h3>Vérifier les noms</h3><p>Indique simplement si chaque nom désigne un personnage ou un lieu.</p></div><div class="character-list">'+(cards||'<div class="content-card"><p>Aucun nom à vérifier pour le moment.</p></div>')+'</div>';
    $('tab-characters').onclick=async e=>{
      const action=e.target.closest('button[data-review]');
      if(!action)return;
      const card=action.closest('article[data-character]');
      if(!card)return;
      const key=card.dataset.character;
      review.decisions[key]=action.dataset.review;
      refreshCharacterProfiles(p);
      renderCharacterProfiles(p);
      await saveProject(p);
      renderCharacterTab(p);
    };
  }
  async function openStudio(id){
    const p=await getProject(id);if(!p)return;currentProjectId=id;if(!p.analysis.internalRelations){p.analysis.internalRelations=characterRelationSuggestions(p);await saveProject(p);}$('studio-title').innerHTML=escapeHTML(p.title)+'<span class="accent">.</span>';$('studio-meta').textContent=p.style+' · Adaptation '+p.mode+' · '+p.fileName;
    $('tab-overview').innerHTML='<div class="stat-grid"><div class="stat"><strong>'+p.analysis.wordCount.toLocaleString('fr-FR')+'</strong><span>MOTS EXTRAITS</span></div><div class="stat"><strong>'+p.analysis.chapterCount+'</strong><span>CHAPITRES REPÉRÉS</span></div><div class="stat"><strong>'+p.analysis.sceneCount+'</strong><span>SCÈNES PROPOSÉES</span></div></div><div class="content-card"><h3>Diagnostic du manuscrit</h3><p>Le texte a été extrait localement. NOVELTOON a repéré '+p.analysis.characters.length+' noms potentiels de personnages et '+p.analysis.dialogueCount+' passages entre guillemets. Le découpage automatique vise environ 1 200 mots par chapitre et privilégie les fins de paragraphes et de phrases. '+(p.analysis.chapterCountEstimated?'Les chapitres sont des propositions estimées à partir de la structure du texte, pas des chapitres narratifs vérifiés par une IA.':'Des titres de chapitres explicites ont été repérés dans le manuscrit.')+'</p></div><div class="content-card"><h3>Direction artistique</h3><p>'+escapeHTML(p.style)+' · '+escapeHTML(p.mode)+'\nFormat visé : épisodes de 30 à 50 cases. Le storyboard initial est volontairement éditable à l’étape suivante.</p></div>';
    renderCharacterTab(p);
    renderCharacterProfiles(p);
    renderArtisticStudio(p);
    await saveProject(p);
    $('tab-scenes').innerHTML='<div class="content-card"><h3>Découpage initial en scènes</h3><p>'+p.analysis.sceneCount+' scène(s) proposées. Les coupures tiennent compte des séparateurs visibles, de certaines transitions temporelles et de la longueur des paragraphes. Les limites restent heuristiques : elles ne remplacent pas une analyse narrative par IA.</p></div><div class="scene-list">'+p.analysis.scenes.map(s=>'<article class="scene"><strong>'+escapeHTML(s.chapter)+' · '+escapeHTML(s.title)+' · '+s.wordCount+' mots</strong><p>'+escapeHTML(s.boundaryReason)+' — '+escapeHTML(s.summary)+'</p>'+s.panels.map(panel=>'<div class="panel-line"><b>Case '+panel.number+' — '+escapeHTML(panel.visual)+'</b><br>'+escapeHTML(panel.description)+'</div>').join('')+'</article>').join('')+'</div>';
    document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.dataset.tab==='artistic'));document.querySelectorAll('.tab-panel').forEach(t=>t.classList.toggle('active',t.id==='tab-artistic'));showView('studio');
  }
  document.querySelectorAll('.tab').forEach(tab=>tab.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t===tab));document.querySelectorAll('.tab-panel').forEach(p=>p.classList.toggle('active',p.id==='tab-'+tab.dataset.tab));}));
  $('export-button').addEventListener('click',async()=>{const p=await getProject(currentProjectId);if(!p)return;const blob=new Blob([JSON.stringify(p,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=(p.title.replace(/[^\p{L}\p{N}-]+/gu,'-')||'noveltoon')+'.json';a.click();URL.revokeObjectURL(url);toast('Projet exporté au format JSON.');});
  renderLibrary().catch(()=>toast('Le stockage local est indisponible dans ce navigateur.'));
})();