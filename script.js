// Final version: lobby, questions, answers, voting and scoring.
const $ = id => document.getElementById(id);
const TYPES = {text:'📝 نص', image:'📷 صورة', both:'✨ نص أو صورة'};
const MAX_QUESTIONS = 50;
const COPY_LABEL = 'نسخ الرمز';
let currentRoom = null, currentPlayer = null, roomChannel = null;
let polling = null, copyTimer = null, busy = false, refreshing = false, refreshAgain = false;
let players = [], packs = null, packLoading = false, mode = 'packs', selectedPack = null;
let customQuestions = [], editIndex = -1, activeQuestionKey = null;
let activeQuestion = null, answerMode = 'text', selectedImage = null, previewUrl = null, uploadedPath = null;
let ownSubmitted = false, answerBusy = false, progress = null, revealedSignature = null;
let voteProgress = null, heartbeatAt = 0;
const ROOM_SESSION = 'yalla-room-v4';
const IMAGE_BUCKET = 'yalla-answers';
const IMAGE_TYPES = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'};

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}
function status(message = '', isError = false) {
    $('statusMessage').textContent = message;
    $('statusMessage').hidden = !message;
    $('statusMessage').classList.toggle('error', isError);
}
function report(error, prefix = 'حدث خطأ') {
    console.error(error);
    status(`${prefix}: ${error.message || error}`, true);
}
function setBusy(value) {
    busy = value;
    $('createRoom').disabled = value;
    $('joinRoom').disabled = value;
    $('leaveRoom').disabled = value;
    updateStartButton();
    updateAnswerButton();
    $('closeVoting').disabled=value; $('playAgain').disabled=value;
}
async function createGuestSession() {
    const {data, error} = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (data.session) return data.session.user;
    const result = await supabaseClient.auth.signInAnonymously();
    if (result.error) throw result.error;
    return result.data.user;
}
function getNickname() {
    const nickname = $('nickname').value.trim();
    if (!nickname || Array.from(nickname).length > 20) {
        status('اكتب اسمك أولاً (من حرف إلى 20 حرف).', true);
        $('nickname').focus();
        return null;
    }
    return nickname;
}
async function enterRoom(joining) {
    if (busy || currentRoom) return;
    const nickname = getNickname();
    if (!nickname) return;
    const code = $('roomCode').value.trim().toUpperCase();
    if (joining && !/^[A-Z0-9]{6}$/.test(code)) {
        status('أدخل رمز غرفة صحيح من 6 أحرف أو أرقام.', true);
        $('roomCode').focus(); return;
    }
    setBusy(true);
    status(joining ? 'جاري الانضمام…' : 'جاري إنشاء الغرفة…');
    try {
        const user = await createGuestSession();
        const {data,error} = await supabaseClient.rpc(joining ? 'join_room' : 'create_room',
            joining ? {p_room_code:code,p_nickname:nickname} : {p_nickname:nickname});
        if (error) throw error;
        currentRoom = {id:data.room_id,code:data.room_code,game_status:'waiting',current_question:0};
        currentPlayer = {id:data.player_id,user_id:user.id,nickname};
        rememberRoom();
        openLobby();
        status();
        await refreshRoom();
    } catch (error) { report(error, joining ? 'تعذر الانضمام' : 'تعذر إنشاء الغرفة'); }
    finally {setBusy(false);}
}
function rememberRoom(){try{sessionStorage.setItem(ROOM_SESSION,JSON.stringify({room:currentRoom,player:currentPlayer}));}catch{}}
async function restoreRoom(){
    let saved;try{saved=JSON.parse(sessionStorage.getItem(ROOM_SESSION)||'null');}catch{return;}
    if(!saved?.room?.id||!saved?.player?.id)return;
    try{
        const {data,error}=await supabaseClient.auth.getSession();if(error)throw error;
        if(data.session?.user.id!==saved.player.user_id){sessionStorage.removeItem(ROOM_SESSION);return;}
        currentRoom=saved.room;currentPlayer=saved.player;$('nickname').value=currentPlayer.nickname;openLobby();await refreshRoom();
    }catch(error){report(error,'تعذر استعادة الغرفة');}
}
function openLobby() {
    $('homePage').hidden = true;
    $('lobbyPage').hidden = false;
    $('displayRoomCode').textContent = currentRoom.code;
    $('copyCode').textContent = COPY_LABEL;
    $('guestWaiting').hidden = false;
    subscribeToRoom();
}
function isHost() {return !!(currentRoom && currentPlayer && currentRoom.host_id === currentPlayer.user_id);}
function subscribeToRoom() {
    unsubscribe();
    const roomId = currentRoom.id;
    $('connectionState').textContent = 'جاري الاتصال…';
    roomChannel = supabaseClient.channel('room-' + roomId)
        .on('postgres_changes',{event:'UPDATE',schema:'public',table:'rooms',filter:`id=eq.${roomId}`},refreshRoom)
        .on('postgres_changes',{event:'INSERT',schema:'public',table:'answers',filter:`room_id=eq.${roomId}`},refreshRoom)
        .on('postgres_changes',{event:'INSERT',schema:'public',table:'players',filter:`room_id=eq.${roomId}`},refreshRoom)
        .on('postgres_changes',{event:'UPDATE',schema:'public',table:'players',filter:`room_id=eq.${roomId}`},refreshRoom)
        .subscribe(state => {
            if (currentRoom?.id !== roomId) return;
            $('connectionState').textContent = state === 'SUBSCRIBED' ? '● متصل مباشرة' : '◌ جاري إعادة الاتصال…';
            if (state === 'SUBSCRIBED') refreshRoom();
        });
    // Polling also handles player deletes and missed events; no global delete subscription.
    polling = setInterval(refreshRoom, 5000);
}
function unsubscribe() {
    clearInterval(polling); polling = null;
    if (roomChannel) {supabaseClient.removeChannel(roomChannel);roomChannel=null;}
}
async function refreshRoom() {
    if (!currentRoom) return;
    if (refreshing) {refreshAgain=true;return;}
    refreshing=true;
    const id = currentRoom.id;
    try {
        if(Date.now()-heartbeatAt>60000){heartbeatAt=Date.now(); const beat=await supabaseClient.rpc('game_heartbeat',{p_room_id:id});if(beat.error){heartbeatAt=0;console.warn(beat.error);}}
        if(currentRoom?.id!==id)return;
        const [r,p] = await Promise.all([
            supabaseClient.from('rooms').select('id,code,host_id,game_status,current_question').eq('id',id).maybeSingle(),
            supabaseClient.from('players').select('id,nickname,is_host,joined_at,score,last_seen').eq('room_id',id).order('joined_at',{ascending:true})
        ]);
        if (currentRoom?.id !== id) return;
        if (r.error) throw r.error;
        if (p.error) throw p.error;
        if (!r.data || !p.data.some(player=>player.id===currentPlayer.id)) {
            resetHome();status('الغرفة غير متاحة أو انتهت عضويتك فيها.',true);return;
        }
        currentRoom = r.data;players=p.data;
        renderPlayers();
        renderLeaderboard();
        const waiting = currentRoom.game_status==='waiting';
        $('hostSetup').hidden = !waiting || !isHost();
        $('guestWaiting').hidden = !waiting || isHost();
        $('gamePage').hidden = waiting;
        $('lobbyTitle').textContent = waiting ? 'غرفة اللعب' : currentRoom.game_status==='finished'?'نتائج اللعبة':'اللعبة بدأت!';
        $('hostMessage').textContent = waiting ? (isHost()?'أنت المضيف، جهّز الأسئلة وابدأ لما تكونوا جاهزين.':'أهلاً '+currentPlayer.nickname+'! استنّى المضيف يبدأ.') : currentRoom.game_status==='finished'?'شكراً لكل اللي لعبوا معنا!':'كل اللاعبين بيشوفوا نفس السؤال.';
        if (waiting && isHost() && packs===null && !packLoading) loadPacks();
        if (!waiting) await renderGame(id);
        else if(activeQuestionKey!==null){resetRound();activeQuestionKey=null;}
        rememberRoom();
        updateStartButton();
    } catch (error) {if(currentRoom?.id===id) report(error,'تعذر تحديث الغرفة');}
    finally {refreshing=false;if(refreshAgain){refreshAgain=false;if(currentRoom) refreshRoom();}}
}
function renderPlayers() {
    $('playerCount').textContent = `${players.length} / 12`;
    $('playerMeter').style.width = `${Math.min(100,players.length/12*100)}%`;
    const fragment=document.createDocumentFragment();
    players.forEach(player=>{
        const li=element('li');
        li.append(element('span',Array.from(player.nickname.trim())[0]||'؟','avatar'),element('span',player.nickname,'player-name'));
        const tags=[];if(player.is_host) tags.push('👑 المضيف');if(player.id===currentPlayer.id)tags.push('أنت');
        if(player.last_seen && Date.now()-Date.parse(player.last_seen)>180000)tags.push('غير متصل مؤخراً');
        if(tags.length) li.append(element('span',tags.join(' · '),'player-tag'));
        fragment.append(li);
    });
    $('playersList').replaceChildren(fragment);
}
async function loadPacks() {
    if(packLoading || !currentRoom || !isHost()) return;
    const id=currentRoom.id;packLoading=true;
    $('reloadPacks').hidden=true;$('packStatus').textContent='جاري تحميل الباقات…';
    try {
        const {data,error}=await supabaseClient.from('question_packs')
            .select('id,name,description,emoji,questions(id,question_text,answer_type,created_at)').order('name');
        if(error)throw error;
        if(currentRoom?.id!==id)return;
        packs=data.map(pack=>({...pack,questions:(pack.questions||[]).sort((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id))}));
        $('packStatus').textContent=packs.length?'':'ما في باقات جاهزة حالياً. جرّب أسئلتك الخاصة.';
        renderPacks();
    } catch(error){if(currentRoom?.id===id){console.error(error);packs=[];$('packStatus').textContent='تعذر تحميل الباقات.';$('reloadPacks').hidden=false;}}
    finally{packLoading=false;updateStartButton();}
}
function setMode(value) {
    mode=value;
    for(const [id,key] of [['packMode','packs'],['customMode','custom']]){
        $(id).classList.toggle('active',mode===key);$(id).setAttribute('aria-pressed',String(mode===key));
    }
    $('packPanel').hidden=mode!=='packs';$('customPanel').hidden=mode!=='custom';
    updateStartButton();
}
function renderPacks() {
    const fragment=document.createDocumentFragment();
    (packs||[]).forEach(pack=>{
        const button=element('button',undefined,'pack');button.type='button';
        button.setAttribute('aria-pressed',String(selectedPack===pack.id));
        button.disabled=!pack.questions.length||pack.questions.length>MAX_QUESTIONS;
        button.append(element('span',pack.emoji||'🎲','pack-emoji'),element('strong',pack.name),element('small',pack.description||''),element('span',`${pack.questions.length} أسئلة`,'pack-meta'));
        button.addEventListener('click',()=>{selectedPack=pack.id;renderPacks();updateStartButton();});
        fragment.append(button);
    });
    $('packsList').replaceChildren(fragment);
    const selected=(packs||[]).find(p=>p.id===selectedPack);
    $('packPreview').hidden=!selected;
    $('previewList').replaceChildren(...(selected?.questions||[]).map((q,i)=>questionRow(q,i,false)));
}
function questionRow(q,i,editable) {
    const li=element('li');const body=element('div',undefined,'q-body');
    body.append(element('div',q.question_text),element('small',TYPES[q.answer_type]||q.answer_type));
    li.append(element('span',String(i+1).padStart(2,'0'),'q-num'),body);
    if(editable){
        const actions=element('div',undefined,'q-actions');
        const control=(label,title,handler,disabled=false)=>{const b=element('button',label,'quiet');b.type='button';b.setAttribute('aria-label',title);b.title=title;b.disabled=disabled;b.addEventListener('click',handler);return b;};
        actions.append(control('↑','تحريك السؤال للأعلى',()=>moveQuestion(i,-1),i===0||editIndex!==-1),control('↓','تحريك السؤال للأسفل',()=>moveQuestion(i,1),i===customQuestions.length-1||editIndex!==-1),control('✎','تعديل السؤال',()=>editQuestion(i)),control('×','حذف السؤال',()=>{if(editIndex!==-1)clearEditor();customQuestions.splice(i,1);renderCustom();},false));
        li.append(actions);
    }
    return li;
}
function renderCustom(){
    $('customCount').textContent=`${customQuestions.length} / ${MAX_QUESTIONS}`;
    $('customList').replaceChildren(...(customQuestions.length?customQuestions.map((q,i)=>questionRow(q,i,true)):[element('li','لسه ما أضفت أسئلة. اكتب أول سؤال فوق!','empty')]));
    updateStartButton();
}
function moveQuestion(i,offset){const j=i+offset;if(j<0||j>=customQuestions.length)return;[customQuestions[i],customQuestions[j]]=[customQuestions[j],customQuestions[i]];renderCustom();}
function editQuestion(i){editIndex=i;const q=customQuestions[i];$('questionText').value=q.question_text;document.querySelector(`input[name="answerType"][value="${q.answer_type}"]`).checked=true;$('addQuestion').textContent='حفظ التعديل';$('cancelEdit').hidden=false;updateCount();renderCustom();$('questionText').focus();}
function clearEditor(){editIndex=-1;$('questionForm').reset();$('addQuestion').textContent='+ إضافة السؤال';$('cancelEdit').hidden=true;updateCount();}
function updateCount(){$('charCount').textContent=`${Array.from($('questionText').value).length} / 500`;updateStartButton();}
function updateStartButton(){
    const pack=(packs||[]).find(p=>p.id===selectedPack);
    const count=mode==='packs'?(pack?.questions.length||0):customQuestions.length;
    const pending=mode==='custom'&&(editIndex!==-1||$('questionText').value.trim()!=='');
    $('selectionSummary').textContent=count?`${count} سؤال جاهز للعب`:'اختار الأسئلة أولاً';
    $('startHint').textContent=pending?'احفظ السؤال الحالي أو امسحه أولاً.':players.length<2?'يلزم وجود لاعبين على الأقل.':count?'الكل رح يشوف نفس السؤال.':'اختار باقة أو أضف أسئلتك الخاصة.';
    $('startGame').disabled=busy||!isHost()||currentRoom?.game_status!=='waiting'||players.length<2||!count||count>MAX_QUESTIONS||pending;
}
async function startGame(){
    if($('startGame').disabled)return;
    setBusy(true);status('جاري بدء اللعبة…');
    try{
        const {error}=await supabaseClient.rpc('start_game', {p_room_id:currentRoom.id,p_pack_id:mode==='packs'?selectedPack:null,p_custom_questions:mode==='custom'?customQuestions:[]});
        if(error)throw error;
        status();await refreshRoom();
    }catch(error){report(error,'تعذر بدء اللعبة');}finally{setBusy(false);}
}
function answerError(message='') {
    $('answerError').textContent=message; $('answerError').hidden=!message;
}
function clearImage(){
    if(previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl=null;selectedImage=null;uploadedPath=null;
    $('answerImage').value='';$('answerPreview').removeAttribute('src');
    $('imagePreviewPanel').hidden=true;$('imageDrop').hidden=false;
    updateAnswerButton();
}
function setAnswerMode(value){
    answerMode=value;
    $('textAnswerPanel').hidden=value!=='text';$('imageAnswerPanel').hidden=value!=='image';
    for(const [id,kind] of [['chooseText','text'],['chooseImage','image']]){
        $(id).classList.toggle('active',value===kind);$(id).setAttribute('aria-pressed',String(value===kind));
    }
    answerError();updateAnswerButton();
}
function updateAnswerButton(){
    const text=$('answerText').value.trim();
    const valid=answerMode==='text'?text.length>0&&Array.from(text).length<=2000:!!selectedImage;
    const locked=busy||answerBusy||ownSubmitted||currentRoom?.game_status!=='answering';
    $('submitAnswer').disabled=locked||!activeQuestion||!valid;
    $('submitAnswer').textContent=answerBusy?'جاري إرسال الإجابة…':'إرسال الإجابة ←';
    for(const id of ['answerText','answerImage','imageDrop','replaceImage','removeImage','chooseText','chooseImage']) $(id).disabled=locked;
    $('revealAnswers').disabled=busy||answerBusy||!progress;
    $('nextQuestion').disabled=busy||answerBusy;
    if(answerBusy)$('leaveRoom').disabled=true;
}
async function chooseImage(file){
    if(!file||answerBusy||busy||ownSubmitted||currentRoom?.game_status!=='answering')return;
    if(!Object.hasOwn(IMAGE_TYPES,file.type)){answerError('اختار صورة JPG أو PNG أو WEBP أو GIF.');return;}
    if(file.size===0||file.size>5*1024*1024){answerError('حجم الصورة لازم يكون أقل من أو يساوي 5 MB.');return;}
    const key=activeQuestionKey;
    const candidate=URL.createObjectURL(file);
    const img=new Image();img.src=candidate;
    try {await img.decode();} catch {URL.revokeObjectURL(candidate);if(activeQuestionKey===key)answerError('الصورة غير صالحة. جرّب صورة ثانية.');return;}
    if(activeQuestionKey!==key||answerBusy||busy||ownSubmitted){URL.revokeObjectURL(candidate);return;}
    clearImage();selectedImage=file;previewUrl=candidate;
    $('answerPreview').src=candidate;$('imageName').textContent=`${file.name} · ${(file.size/1024).toFixed(0)} KB`;
    $('imageDrop').hidden=true;$('imagePreviewPanel').hidden=false;answerError();updateAnswerButton();
}
function rankedPlayers(){return [...players].sort((a,b)=>(b.score||0)-(a.score||0)||String(a.joined_at||'').localeCompare(String(b.joined_at||''))||a.id.localeCompare(b.id));}
function renderRanking(target){
    const sorted=rankedPlayers();let rank=0,previous=null;
    $(target).replaceChildren(...sorted.map((p,i)=>{const score=p.score||0;if(score!==previous)rank=i+1;previous=score;
        const li=element('li',undefined,'rank-row');li.append(element('span',rank===1?'👑':String(rank),'rank-number'),element('span',p.nickname+(p.id===currentPlayer?.id?' (أنت)':''),'rank-name'),element('strong',String(score),'rank-score'));return li;}));
}
function renderLeaderboard(){ $('leaderboardPanel').hidden=!currentRoom||['waiting','finished'].includes(currentRoom.game_status);if(!$('leaderboardPanel').hidden)renderRanking('leaderboard'); }
function renderFinal(){
    const sorted=rankedPlayers(), top=sorted[0]?.score||0, winners=sorted.filter(p=>(p.score||0)===top);
    $('winnerNames').textContent=top===0?'الجمعة كانت حلوة!':winners.length>1?'تعادل! '+winners.map(p=>p.nickname).join('، '):'الفائز: '+winners[0].nickname;
    $('winnerDetails').textContent=top===0?'ما في أصوات مسجلة — شكراً لكل اللي لعبوا.':`${top} نقطة · ${winners.length>1?'مبروك للفائزين!':'مبروك!'}`;
    renderRanking('finalRanking');$('playAgain').hidden=!isHost();$('replayHint').textContent=isHost()?'ابدأ لعبة جديدة بنفس الغرفة والأصحاب.':'استنّى المضيف إذا بدكم تلعبوا مرة ثانية.';
}
function resetRound(){
    activeQuestion=null;ownSubmitted=false;progress=null;voteProgress=null;revealedSignature=null;
    clearImage();$('answerText').value='';$('answerCharCount').textContent='0 / 2000';answerError();
    $('revealedAnswers').replaceChildren();
    for(const id of ['answerForm','answerProgress','submittedPanel','revealedPanel','finishedPanel','roundControls','revealAnswers','closeVoting','nextQuestion'])$(id).hidden=true;
}
async function renderGame(roomId){
    const position=currentRoom.current_question;const phase=currentRoom.game_status;
    const key=`${roomId}:${position}:${phase}`;
    if(activeQuestionKey!==key){
        resetRound();
        if(phase==='finished'){
            $('gamePhase').textContent='انتهت اللعبة';$('gameQuestion').textContent='يعطيكم العافية!';$('gameAnswerType').textContent='';$('gameAnswerType').hidden=true;$('questionProgress').textContent='النهاية';$('questionMeter').style.width='100%';$('finishedPanel').hidden=false;activeQuestionKey=key;renderFinal();return;
        }
        const {data,error,count}=await supabaseClient.from('room_questions').select('id,position,question_text,answer_type',{count:'exact'}).eq('room_id',roomId).order('position');
        if(error)throw error;if(currentRoom?.id!==roomId)return;
        const q=data.find(q=>q.position===position);if(!q)throw new Error('لم يتم العثور على السؤال الحالي');
        activeQuestion=q;activeQuestionKey=key;
        $('gamePhase').textContent=phase==='revealing'?'وقت التصويت':phase==='results'?'نتائج الجولة':'دوركم تجاوبوا';$('gameQuestion').textContent=q.question_text;
        $('questionProgress').textContent=`السؤال ${position} من ${count??data.length}`;$('gameAnswerType').hidden=false;$('gameAnswerType').textContent=TYPES[q.answer_type];
        $('questionMeter').style.width=`${position/(count||data.length)*100}%`;
        $('answerChoice').hidden=q.answer_type!=='both';setAnswerMode(q.answer_type==='image'?'image':'text');
        $('nextQuestion').textContent=position===(count??data.length)?'إنهاء اللعبة ✓':'السؤال التالي ←';
        $('gameQuestion').focus({preventScroll:true});
    }
    if(phase==='finished'){renderFinal();return;}
    const q=activeQuestion;
    const {data,error}=await supabaseClient.rpc('game_answer_progress',{p_room_id:roomId,p_question_id:q.id});
    if(error)throw error;if(currentRoom?.id!==roomId||activeQuestionKey!==key)return;
    progress=data;ownSubmitted=ownSubmitted||!!data.submitted;
    $('answerProgress').hidden=false;$('answeredCount').textContent=`${data.answered} / ${data.total}`;
    $('answerMeter').style.width=`${data.total?Math.min(100,data.answered/data.total*100):0}%`;
    $('answerForm').hidden=phase!=='answering'||ownSubmitted;
    $('submittedPanel').hidden=phase!=='answering'||!ownSubmitted;
    $('revealedPanel').hidden=!['revealing','results'].includes(phase);
    $('roundControls').hidden=!isHost();$('revealAnswers').hidden=!isHost()||phase!=='answering';$('closeVoting').hidden=!isHost()||phase!=='revealing';$('nextQuestion').hidden=!isHost()||phase!=='results';
    $('revealAnswers').textContent=data.answered>=data.total?'عرض الإجابات 🎉':'عرض الإجابات الآن';
    updateAnswerButton();
    if(['revealing','results'].includes(phase))await renderRevealed(roomId,q.id,key,phase);
}
async function renderRevealed(roomId,questionId,key,phase){
    const [answersResult,votesResult]=await Promise.all([
      supabaseClient.from('answers').select('id,player_id,answer_text,image_path').eq('room_id',roomId).eq('room_question_id',questionId).order('submitted_at'),
      supabaseClient.rpc('game_vote_progress',{p_room_id:roomId,p_question_id:questionId})]);
    if(answersResult.error)throw answersResult.error;if(votesResult.error)throw votesResult.error;if(activeQuestionKey!==key)return;
    const data=answersResult.data;voteProgress=votesResult.data;
    const v=voteProgress;
    $('revealedTitle').textContent=phase==='results'?'نتائج الجولة 🏅':'اختار إجابتك المفضلة!';
    $('voteCount').textContent=phase==='results'?`${Object.values(v.counts||{}).reduce((a,b)=>a+b,0)} صوت`:`${v.voted} / ${v.eligible}`;
    $('voteHint').textContent=phase==='results'?'كل صوت = نقطة واحدة.':v.my_vote?'تم تسجيل صوتك! استنّى النتائج.':v.can_vote?'صوت واحد فقط — ما بتقدر تصوّت لنفسك.':'ما في إجابة للاعب آخر حتى تصوّت إلها.';
    $('closeVoting').textContent=v.voted>=v.eligible?'عرض النتائج 🎉':'إنهاء التصويت وعرض النتائج';
    const signature=JSON.stringify([data,players.map(p=>[p.id,p.nickname]),v.my_vote,v.can_vote,v.counts,phase]);
    if(revealedSignature===signature)return;
    const fragment=document.createDocumentFragment();const max=Math.max(0,...Object.values(v.counts||{}));
    for(const a of data){
        const card=element('article',undefined,'revealed-answer vote-card');
        const own=a.player_id===currentPlayer.id, mine=v.my_vote===a.id;
        card.append(element('strong',(phase==='results'?players.find(p=>p.id===a.player_id)?.nickname||'لاعب':own?'إجابتك':'إجابة لاعب')+(mine?' · صوتك ✓':'')));
        if(a.answer_text!==null)card.append(element('p',a.answer_text));
        else if(a.image_path){
            const result=await supabaseClient.storage.from(IMAGE_BUCKET).createSignedUrl(a.image_path,3600);
            if(result.error){card.append(element('small','تعذر تحميل الصورة.'));}
            else {const img=element('img');img.src=result.data.signedUrl;img.alt='إجابة بصورة';img.addEventListener('error',()=>{img.hidden=true;card.append(element('small','تعذر عرض الصورة.'));});card.append(img);}
        }
        if(phase==='results'){
            const points=v.counts?.[a.id]||0;card.append(element('span',`${points} صوت · +${points} نقطة`,'vote-points'));
            if(max>0&&points===max){card.classList.add('round-winner');card.append(element('span','🏅 من الإجابات الفائزة','winner-tag'));}
        }else{
            const button=element('button',own?'إجابتك':mine?'تم التصويت ✓':'صوّت لهذه الإجابة','secondary vote-button');button.type='button';button.disabled=own||!!v.my_vote||!v.can_vote;button.addEventListener('click',()=>castVote(a.id));card.append(button);
            if(mine)card.classList.add('voted-card');
        }
        fragment.append(card);
    }
    if(!data.length)fragment.append(element('p','ما حدا أرسل إجابة بهالجولة.'));
    if(activeQuestionKey!==key)return;
    $('revealedAnswers').replaceChildren(fragment);revealedSignature=signature;
}
async function castVote(answerId){
    if(busy||!activeQuestion||currentRoom?.game_status!=='revealing'||voteProgress?.my_vote)return;
    setBusy(true);document.querySelectorAll('.vote-button').forEach(b=>b.disabled=true);
    try{const {error}=await supabaseClient.rpc('cast_game_vote',{p_room_id:currentRoom.id,p_question_id:activeQuestion.id,p_answer_id:answerId});if(error)throw error;status();}
    catch(error){report(error,'تعذر التصويت');}
    finally{setBusy(false);revealedSignature=null;await refreshRoom();}
}
async function submitAnswer(event){
    event.preventDefault();if($('submitAnswer').disabled||!currentRoom||!activeQuestion)return;
    const roomId=currentRoom.id,questionId=activeQuestion.id,key=activeQuestionKey,kind=answerMode;
    const file=selectedImage,text=$('answerText').value.trim();
    answerBusy=true;setBusy(true);answerError();
    try{
        let path=null;
        if(kind==='image'){
            path=uploadedPath;
            if(!path){
                const filename=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
                const uuid=filename.replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
                path=`${roomId}/${questionId}/${currentPlayer.user_id}/${uuid}.${IMAGE_TYPES[file.type]}`;
                const result=await supabaseClient.storage.from(IMAGE_BUCKET).upload(path,file,{contentType:file.type,upsert:false,cacheControl:'60'});
                if(result.error)throw result.error;
                if(activeQuestionKey===key)uploadedPath=path;
            }
        }
        const {error}=await supabaseClient.rpc('submit_game_answer',{p_room_id:roomId,p_question_id:questionId,p_answer_text:kind==='text'?text:null,p_image_path:path});
        if(error)throw error;
        if(activeQuestionKey===key){ownSubmitted=true;$('answerForm').hidden=true;$('submittedPanel').hidden=false;clearImage();}
        await refreshRoom();
    }catch(error){console.error(error);if(activeQuestionKey===key)answerError('تعذر إرسال الإجابة: '+(error.message||error));await refreshRoom();}
    finally{answerBusy=false;setBusy(false);}
}
async function advanceRound(action){
    if(busy||answerBusy||!isHost()||!activeQuestion)return;
    if(action==='reveal'&&progress&&progress.answered<progress.total&&!window.confirm('لسه في لاعبين ما جاوبوا. متأكد بدك تعرض الإجابات؟'))return;
    if(action==='score'&&(!voteProgress||(voteProgress.voted<voteProgress.eligible&&!window.confirm('لسه في لاعبين ما صوّتوا. بدك تنهي التصويت؟'))))return;
    setBusy(true);
    try{const {error}=await supabaseClient.rpc('advance_game_round',{p_room_id:currentRoom.id,p_question_id:activeQuestion.id,p_action:action});if(error)throw error;status();await refreshRoom();}
    catch(error){report(error,'تعذر تحديث الجولة');}finally{setBusy(false);}
}
function resetHome(){
    unsubscribe();clearTimeout(copyTimer);resetRound();heartbeatAt=0;try{sessionStorage.removeItem(ROOM_SESSION);}catch{}
    $('leaderboardPanel').hidden=true;
    currentRoom=null;currentPlayer=null;players=[];packs=null;selectedPack=null;customQuestions=[];activeQuestionKey=null;
    clearEditor();renderCustom();renderPacks();setMode('packs');$('hostSetup').hidden=true;$('gamePage').hidden=true;$('guestWaiting').hidden=true;
    $('lobbyPage').hidden=true;$('homePage').hidden=false;$('roomCode').value='';$('playersList').replaceChildren();status();
}
$('createRoom').addEventListener('click',()=>enterRoom(false));
$('joinForm').addEventListener('submit',e=>{e.preventDefault();enterRoom(true);});
$('roomCode').addEventListener('input',e=>{e.target.value=e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'');});
$('copyCode').addEventListener('click',async()=>{
    if(!currentRoom)return;
    try{await navigator.clipboard.writeText(currentRoom.code);$('copyCode').textContent='تم النسخ ✓';clearTimeout(copyTimer);copyTimer=setTimeout(()=>$('copyCode').textContent=COPY_LABEL,2000);}
    catch{status('انسخ الرمز يدوياً: '+currentRoom.code);}
});
$('leaveRoom').addEventListener('click',async()=>{
    if(busy||!currentRoom)return;
    setBusy(true);
    try{const {error}=await supabaseClient.rpc('leave_room',{p_room_id:currentRoom.id});if(error)throw error;resetHome();}
    catch(error){report(error,'تعذر مغادرة الغرفة');}finally{setBusy(false);}
});
$('packMode').addEventListener('click',()=>setMode('packs'));
$('customMode').addEventListener('click',()=>setMode('custom'));
$('reloadPacks').addEventListener('click',loadPacks);
$('questionText').addEventListener('input',updateCount);
$('cancelEdit').addEventListener('click',()=>{clearEditor();renderCustom();});
$('questionForm').addEventListener('submit',e=>{
    e.preventDefault();const question_text=$('questionText').value.trim();
    if(!question_text||Array.from(question_text).length>500){status('اكتب سؤالاً من حرف إلى 500 حرف.',true);return;}
    if(editIndex===-1&&customQuestions.length>=MAX_QUESTIONS){status('الحد الأقصى 50 سؤالاً.',true);return;}
    const answer_type=document.querySelector('input[name="answerType"]:checked').value;
    const q={question_text,answer_type};
    if(editIndex===-1)customQuestions.push(q);else customQuestions[editIndex]=q;
    clearEditor();renderCustom();status();$('questionText').focus();
});
$('startGame').addEventListener('click',startGame);
renderCustom();

$('chooseText').addEventListener('click',()=>setAnswerMode('text'));
$('chooseImage').addEventListener('click',()=>setAnswerMode('image'));
$('answerText').addEventListener('input',()=>{$('answerCharCount').textContent=`${Array.from($('answerText').value).length} / 2000`;updateAnswerButton();});
$('imageDrop').addEventListener('click',()=>$('answerImage').click());
$('replaceImage').addEventListener('click',()=>$('answerImage').click());
$('removeImage').addEventListener('click',()=>{clearImage();answerError();});
$('answerImage').addEventListener('change',e=>{const file=e.target.files[0];e.target.value='';chooseImage(file);});
for(const event of ['dragenter','dragover'])$('imageDrop').addEventListener(event,e=>{e.preventDefault();if(!busy&&!answerBusy)$('imageDrop').classList.add('dragging');});
for(const event of ['dragleave','drop'])$('imageDrop').addEventListener(event,e=>{e.preventDefault();$('imageDrop').classList.remove('dragging');if(event==='drop')chooseImage(e.dataTransfer.files[0]);});
$('answerForm').addEventListener('submit',submitAnswer);
$('revealAnswers').addEventListener('click',()=>advanceRound('reveal'));
$('nextQuestion').addEventListener('click',()=>advanceRound('next'));

$('closeVoting').addEventListener('click',()=>advanceRound('score'));
$('playAgain').addEventListener('click',async()=>{
    if(busy||!isHost()||currentRoom?.game_status!=='finished')return;
    if(!window.confirm('بدكم تبدأوا لعبة جديدة؟ النقاط والإجابات السابقة رح تنحذف.'))return;
    setBusy(true);try{const {error}=await supabaseClient.rpc('reset_finished_game',{p_room_id:currentRoom.id});if(error)throw error;status();await refreshRoom();}catch(error){report(error,'تعذر بدء لعبة جديدة');}finally{setBusy(false);}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&currentRoom){heartbeatAt=0;refreshRoom();}});
restoreRoom();
