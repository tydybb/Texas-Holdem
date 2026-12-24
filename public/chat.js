/* Room-local history and non-layout-affecting five-second speech bubbles. */
(() => {
 const panel=document.getElementById('table-chat'), history=document.getElementById('chat-history'), input=document.getElementById('chat-input');
 const quick=document.getElementById('quick-talk'), phrases=document.getElementById('chat-phrases');
 const mobileHistory=document.getElementById('quick-history');
 function togglePhrases(show) {
   quick.setAttribute('aria-expanded', String(show));
   phrases.classList.toggle('hidden', !show);
   if(show) mobileHistory.scrollTop=mobileHistory.scrollHeight;
 }
 quick.onclick=()=>togglePhrases(phrases.classList.contains('hidden'));
 phrases.onclick=event=>{
   const phrase=event.target.closest('button');
   if (!phrase) return;
   send({type:'chat',text:phrase.textContent});
   togglePhrases(false);
   quick.focus();
 };
 document.addEventListener('pointerdown',event=>{
   if (!phrases.classList.contains('hidden') && !phrases.contains(event.target) && !quick.contains(event.target)) togglePhrases(false);
 });
 document.addEventListener('keydown',event=>{
   if (event.key==='Escape' && !phrases.classList.contains('hidden')) {
     togglePhrases(false);
     quick.focus();
   }
 });
 // Keep the cards legible when a short viewport leaves no room between rows.
 function placeBubbles(){
   const bubbles=document.querySelectorAll('.seat-chat');
   if (!bubbles.length) return;
   const middle=document.querySelector('.board-wrap').getBoundingClientRect();
   for(const bubble of bubbles){
     bubble.classList.remove('inside');
     const r=bubble.getBoundingClientRect();
     if(r.top<middle.bottom && r.bottom>middle.top) bubble.classList.add('inside');
   }
 }
 let signature='', timers=new Map();
 document.getElementById('chat-form').onsubmit=event=>{
  event.preventDefault();const text=input.value.trim();
  if(text && connected()){send({type:'chat',text});input.value='';}
 };
 document.getElementById('chat-toggle').onclick=()=>{
  const collapsed=panel.classList.toggle('collapsed');
  document.getElementById('chat-toggle').textContent=collapsed?'+':'−';
  document.getElementById('chat-toggle').setAttribute('aria-label',collapsed?'展开聊天记录':'收起聊天记录');
 };
 window.PokerChat={placeBubbles,update(state){
  const messages=state.chat||[], key=JSON.stringify([state.mode,messages]);
  if(signature!==key){
   const atBottom=history.scrollHeight-history.scrollTop-history.clientHeight<32;
   const atMobileBottom=mobileHistory.scrollHeight-mobileHistory.scrollTop-mobileHistory.clientHeight<32;
   history.replaceChildren();
   mobileHistory.replaceChildren();
   for(const message of messages){
    const row=document.createElement('p'),name=document.createElement('b'),text=document.createElement('span');
    name.textContent=message.name+'：';text.textContent=message.text;row.append(name,text);history.appendChild(row);
    mobileHistory.appendChild(row.cloneNode(true));
   }
   if(!messages.length){const empty=document.createElement('p');empty.textContent='本桌消息显示在这里';history.appendChild(empty);}
   if(atBottom || !signature)history.scrollTop=history.scrollHeight;
   if(atMobileBottom)mobileHistory.scrollTop=mobileHistory.scrollHeight;
   signature=key;
  }
  document.querySelectorAll('.seat-chat').forEach(el=>el.remove());
  for(const timer of timers.values())clearTimeout(timer);timers.clear();
  for(const player of state.players||[]){
   if(player.empty)continue;
   const message=[...messages].reverse().find(m=>m.name===player.name);
   const remaining=message?5000-((state.serverTime||Date.now())-message.time):0;
   if(remaining<=0)continue;
   const seat=document.querySelector('.seat[data-seat="'+player.seat+'"]');if(!seat)continue;
   const bubble=document.createElement('div'),text=document.createElement('span');
   bubble.className='seat-chat';text.textContent=message.text;bubble.appendChild(text);
   const table=seat.closest('.table-outer');
   if(table && seat.getBoundingClientRect().top<table.getBoundingClientRect().top+table.clientHeight/2)bubble.classList.add('below');
   seat.appendChild(bubble);timers.set(player.seat,setTimeout(()=>bubble.remove(),remaining));
  }
  placeBubbles();
 }};
})();
