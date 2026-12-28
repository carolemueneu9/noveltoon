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
    // Liste de lieux fréquents dans les éditions françaises du Prince.
    // Elle évite de confondre les noms géographiques avec des personnes.
    const places=new Set((
      'Italie|France|Espagne|Allemagne|Suisse|Angleterre|Hongrie|Turquie|Grèce|Empire|Empire romain|'
      +'Florence|Florentin|Florentins|Venise|Vénitien|Vénitiens|Milan|Milanais|Rome|Romain|Romains|'
      +'Naples|Napolitain|Napolitains|Pise|Pise|Gênes|Génois|Lucques|Sienne|Ferrare|Bologne|'
      +'Rimini|Urbino|Pérouse|Pérousin|Forli|Forlì|Imola|Faenza|Ravenne|Plaisance|Parme|'
      +'Lombardie|Toscane|Romagne|Ombrie|Ligurie|Sicile|Sardaigne|Calabre|Pouilles|'
      +'France|Espagne|Aragon|Castille|Navarre|Catalogne|Provence|Bourgogne|'
      +'Rome|Vatican|Tibre|Rubicon|Toscane|Adriatique|Méditerranée|'
      +'Allemagne|Autriche|Bohême|Pologne|Russie|Dalmatie|'
      +'Alexandrie|Égypte|Syrie|Jérusalem|Constantinople|'
      +'Pistoie|Arezzo|Cortone|Volterra|Camerino|Città di Castello|'
      +'Piombino|Pesaro|Cesen|Cesena|Carpi|Mantoue|Mantoue|'
      +'Valentino|Valentinois'
    ).split('|').map(x=>x.toLocaleLowerCase('fr')));

    const stop=new Set(('Le|La|Les|Des|Une|Un|Dans|Alors|Mais|Pour|Quand|Comme|Cette|Celui|Elle|Nous|Vous|Après|Avant|Chapitre|Chapter|Monsieur|Madame|Ainsi|Cependant|Toutefois|Or|Donc|Puis|Enfin|D abord|Il|Ils|On|Son|Sa|Ses|Ce|Cet|Ces|Chaque|Plusieurs|Autre|Autres|Néanmoins|Lorsque|Parce|Selon|Depuis|Durant|Pendant|Toute|Tous|Toutes|Aucun|Aucune|Quel|Quelle|Quels|Quelles|Même|Mêmes|Tel|Telle|Tels|Telles|Votre|Vos|Notre|Nos|Mon|Ma|Mes|Ton|Ta|Tes').split('|').map(x=>x.toLocaleLowerCase('fr')));

    const humanContext=/\b(?:dit|disait|répondit|répond|écrivit|écrit|ordonna|commande|conseilla|conseille|demanda|demande|ajouta|ajoute|pensa|pensait|jugea|juge|appela|appelé|rencontra|rencontré|envoya|envoyé|naquit|mourut|succéda|gouverna|régna|combattit|attaqua|défendit|s'allia|trahit|son|sa|ses|lui|il|elle|duc|duchesse|roi|reine|prince|princesse|pape|cardinal|seigneur|seigneurie|capitaine|condottiere|empereur|souverain|monarque|seigneur|messire|maître|maitre|monsieur|madame)\b/i;
    const peopleKnown=/^(?:Machiavel|Nicolas Machiavel|César Borgia|Cesare Borgia|Alexandre VI|Alexandre|Jules II|Jules|Louis XII|Louis|Ferdinand d'Aragon|Ferdinand|Maximilien|Maximilien Ier|Ludovic le More|Ludovic Sforza|Francesco Sforza|Guidobaldo|Guidobaldo d'Urbino|Giovanni|Catherine Sforza|Oliverotto da Fermo|Agathocle|Agathocles|Darius|David|Moïse|Moise|Romulus|Thésée|Thesee|Hiéron|Hieron|Sextus|Borgia)$/i;
    const counts=new Map();
    const evidence=new Map();
    const re=/\b[A-ZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜ][a-zàâäçéèêëîïôöùûü'-]{2,}(?:\s+(?:d['’]|de|du|des|la|le|di|da|del)\s+)?(?:[A-ZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜ][a-zàâäçéèêëîïôöùûü'-]{2,})?(?:\s+[A-ZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜ][a-zàâäçéèêëîïôöùûü'-]{2,})?/g;
    const sentences=sentenceSplit(text);
    for(const sentence of sentences){
      for(const m of sentence.matchAll(re)){
        const name=m[0].replace(/\s+/g,' ').trim();
        const key=name.toLocaleLowerCase('fr');
        if(stop.has(name.split(/\s+/)[0].toLocaleLowerCase('fr')))continue;
        if(places.has(key)||name.split(/\s+/).some(part=>places.has(part.toLocaleLowerCase('fr'))))continue;
        if(name.length<3)continue;
        counts.set(name,(counts.get(name)||0)+1);
        if(!evidence.has(name))evidence.set(name,[]);
        const list=evidence.get(name);
        if(list.length<3&&!list.includes(sentence))list.push(sentence.slice(0,260));
      }
    }
    const results=[];
    for(const [name,count] of counts){
      const samples=evidence.get(name)||[];
      const contextual=samples.some(x=>humanContext.test(x));
      const known=peopleKnown.test(name);
      // Un nom isolé n'est jamais présenté comme personnage confirmé.
      if(count<2&&!contextual&&!known)continue;
      results.push({
        name,count,
        status:(known||(count>=2&&contextual))?'Personne probable':'À vérifier',
        confidence:known?'Élevée':(count>=2&&contextual?'Moyenne':'Faible'),
        evidence:samples,
        description:known?'Nom historique reconnu ou forme courante à confirmer selon l’édition.':(contextual?'Le nom apparaît dans un contexte pouvant désigner une personne.':'Nom récurrent, mais le contexte ne suffit pas à confirmer qu’il s’agit d’un personnage.')
      });
    }
    return results.sort((a,b)=>(a.status==='Personne probable'?0:1)-(b.status==='Personne probable'?0:1)||b.count-a.count).slice(0,40);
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
      const chapters=splitChapters(text);const analysis=analyze(text,chapters);analysis.chapterTargetWords=CHAPTER_TARGET_WORDS;analysis.chapterCountEstimated=chapters.some(c=>c.estimated);
      const project={id:uid(),title:$('novel-title').value.trim(),fileName:selectedFile.name,fileSize:selectedFile.size,style:$('art-style').value,mode:$('adaptation-mode').value,createdAt:new Date().toISOString(),sourceText:text,chapters,analysis};
      await saveProject(project);currentProjectId=project.id;selectedFile=null;$('novel-file').value='';$('file-name').textContent='';$('novel-title').value='';validateImport();await renderLibrary();await openStudio(project.id);toast('Roman importé et analysé sur cet appareil.');
    }catch(err){$('import-error').textContent=err.message||'Une erreur est survenue pendant l’import.';}
    finally{btn.disabled=false;btn.innerHTML='Importer et analyser le roman <span>→</span>';validateImport();}
  });
  async function renderLibrary(){
    const projects=(await allProjects()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));$('project-count').textContent=projects.length;$('empty-state').style.display=projects.length?'none':'block';
    $('project-list').innerHTML=projects.map(p=>'<article class="project-card" data-project="'+escapeHTML(p.id)+'"><div class="project-symbol">✧</div><h3>'+escapeHTML(p.title)+'</h3><p>'+escapeHTML(p.style)+' · '+p.analysis.chapterCount+' chapitre(s) · '+p.analysis.sceneCount+' scène(s)</p><p style="margin-top:12px">'+new Date(p.createdAt).toLocaleDateString('fr-FR')+' · '+escapeHTML(p.fileName)+'</p></article>').join('');
    document.querySelectorAll('[data-project]').forEach(el=>el.addEventListener('click',()=>openStudio(el.dataset.project)));
  }
  async function openStudio(id){
    const p=await getProject(id);if(!p)return;currentProjectId=id;$('studio-title').innerHTML=escapeHTML(p.title)+'<span class="accent">.</span>';$('studio-meta').textContent=p.style+' · Adaptation '+p.mode+' · '+p.fileName;
    $('tab-overview').innerHTML='<div class="stat-grid"><div class="stat"><strong>'+p.analysis.wordCount.toLocaleString('fr-FR')+'</strong><span>MOTS EXTRAITS</span></div><div class="stat"><strong>'+p.analysis.chapterCount+'</strong><span>CHAPITRES REPÉRÉS</span></div><div class="stat"><strong>'+p.analysis.sceneCount+'</strong><span>SCÈNES PROPOSÉES</span></div></div><div class="content-card"><h3>Diagnostic du manuscrit</h3><p>Le texte a été extrait localement. NOVELTOON a repéré '+p.analysis.characters.length+' noms potentiels de personnages et '+p.analysis.dialogueCount+' passages entre guillemets. Le découpage automatique vise environ 1 200 mots par chapitre et privilégie les fins de paragraphes et de phrases. '+(p.analysis.chapterCountEstimated?'Les chapitres sont des propositions estimées à partir de la structure du texte, pas des chapitres narratifs vérifiés par une IA.':'Des titres de chapitres explicites ont été repérés dans le manuscrit.')+'</p></div><div class="content-card"><h3>Direction artistique</h3><p>'+escapeHTML(p.style)+' · '+escapeHTML(p.mode)+'\nFormat visé : épisodes de 30 à 50 cases. Le storyboard initial est volontairement éditable à l’étape suivante.</p></div>';
    $('tab-characters').innerHTML='<div class="content-card"><h3>Personnes et personnages possibles</h3><p>Les noms géographiques fréquents (villes, pays et régions) sont filtrés. Les autres noms sont classés selon leur fréquence et leur contexte. Cette détection reste automatique : vérifie les extraits avant de valider un personnage.</p></div><div class="character-list">'+(p.analysis.characters.length?p.analysis.characters.map(c=>'<div class="character"><strong>'+escapeHTML(c.name)+'</strong><p><b>'+escapeHTML(c.status)+'</b> · confiance '+escapeHTML(c.confidence)+'<br>Occurrences : '+c.count+'<br>'+escapeHTML(c.description)+'</p>'+(c.evidence||[]).map(e=>'<blockquote>'+escapeHTML(e)+'</blockquote>').join('')+'</div>').join(''):'<div class="content-card"><p>Aucune personne récurrente suffisamment identifiable. Cela ne signifie pas qu’il n’y a aucun personnage : la détection préfère ne pas inventer.</p></div>')+'</div>';
    $('tab-scenes').innerHTML='<div class="content-card"><h3>Découpage initial en scènes</h3><p>'+p.analysis.sceneCount+' scène(s) proposées. Les coupures tiennent compte des séparateurs visibles, de certaines transitions temporelles et de la longueur des paragraphes. Les limites restent heuristiques : elles ne remplacent pas une analyse narrative par IA.</p></div><div class="scene-list">'+p.analysis.scenes.map(s=>'<article class="scene"><strong>'+escapeHTML(s.chapter)+' · '+escapeHTML(s.title)+' · '+s.wordCount+' mots</strong><p>'+escapeHTML(s.boundaryReason)+' — '+escapeHTML(s.summary)+'</p>'+s.panels.map(panel=>'<div class="panel-line"><b>Case '+panel.number+' — '+escapeHTML(panel.visual)+'</b><br>'+escapeHTML(panel.description)+'</div>').join('')+'</article>').join('')+'</div>';
    $('tab-source').innerHTML='<div class="content-card"><h3>Texte extrait · '+p.analysis.wordCount.toLocaleString('fr-FR')+' mots</h3><p>Ce contenu est stocké dans la base locale de ce navigateur. Il n’est pas envoyé dans le dépôt GitHub.</p></div><pre class="source-text">'+escapeHTML(p.sourceText)+'</pre>';
    document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.dataset.tab==='overview'));document.querySelectorAll('.tab-panel').forEach(t=>t.classList.toggle('active',t.id==='tab-overview'));showView('studio');
  }
  document.querySelectorAll('.tab').forEach(tab=>tab.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t===tab));document.querySelectorAll('.tab-panel').forEach(p=>p.classList.toggle('active',p.id==='tab-'+tab.dataset.tab));}));
  $('export-button').addEventListener('click',async()=>{const p=await getProject(currentProjectId);if(!p)return;const blob=new Blob([JSON.stringify(p,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=(p.title.replace(/[^\p{L}\p{N}-]+/gu,'-')||'noveltoon')+'.json';a.click();URL.revokeObjectURL(url);toast('Projet exporté au format JSON.');});
  renderLibrary().catch(()=>toast('Le stockage local est indisponible dans ce navigateur.'));
})();