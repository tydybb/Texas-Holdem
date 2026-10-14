'use strict';
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { WebSocketServer } = require('ws');
const { createRoom } = require('./room');
const { createAquarium } = require('./aquarium');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PASSWORD = process.env.ROOM_PASSWORD || '8888';
const NAMES = ['大橙子','力文','飞哥','王总','宝哥'];
const sessions = new Map();
let rooms, wss;
function send(ws, msg) { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); }
function lobby() { return { type: 'lobby', taken: [...sessions.values()].map(s => s.name), spectating: [], rooms: Object.values(rooms).map(r => r.summary()) }; }
function broadcastLobby() { if (rooms && wss) for (const ws of wss.clients) send(ws, lobby()); }
function hall(s) { if(s.aquarium)aquarium.control(s.name,false); s.aquarium=false; send(s.ws, { type: 'hall', name:s.name, token:s.token, rooms:lobby().rooms }); }
function expireHall(s) {
  clearTimeout(s.timer);
  if (!s.ws && !s.room) s.timer=setTimeout(()=>{ if (!s.ws && !s.room) { sessions.delete(s.token); broadcastLobby(); } },Number(process.env.DISCONNECT_KICK_MS||10000));
}
// Room membership removal is authoritative even after its socket has closed.
function releaseDisconnectedRole(kind, roomToken) {
  const s=[...sessions.values()].find(s=>s.room===kind && s.roomToken===roomToken);
  if(!s || s.ws)return; // Online departures continue through the normal hall notification.
  clearTimeout(s.timer);
  s.room=null;s.roomToken=null;s.bridge=null;
  sessions.delete(s.token);
  broadcastLobby();
}
class RoomSocket extends EventEmitter {
  constructor(session) { super(); this.session=session; this.readyState=1; }
  send(raw) {
    const s=this.session, msg=JSON.parse(raw);
    if (s.bridge!==this) return;
    if (msg.type==='lobby') return;
    if (msg.type==='joined'||msg.type==='spectating') { s.roomToken=msg.token; msg.token=s.token; }
    if (msg.type==='kicked') {
      if (msg.code==='SESSION_REPLACED') return;
      s.room=null; s.roomToken=null; s.bridge=null; this.close();
      hall(s); expireHall(s); return;
    }
    send(s.ws,msg);
  }
  ping() { this.isAlive=true; }
  close() { if(this.readyState!==3) { this.readyState=3; this.emit('close'); } }
  message(msg) { this.emit('message',JSON.stringify(msg)); }
}
rooms={normal:createRoom({kind:'normal',dataDir:DATA_DIR,onChange:broadcastLobby,onPlayerRemoved:token=>releaseDisconnectedRole('normal',token)})};
for(const kind of ['tournament','cash']) rooms[kind]=createRoom({kind,dataDir:DATA_DIR,sharedScores:rooms.normal.scoreStore,onChange:broadcastLobby,onPlayerRemoved:token=>releaseDisconnectedRole(kind,token)});
const aquarium=createAquarium({dataDir:DATA_DIR,names:NAMES,results:()=>rooms.normal.scoreStore.getAquariumResults(),pendingDay:()=>rooms.normal.pendingScoreDay(),tournaments:()=>rooms.tournament.tournamentResults()});
function showAquarium(s) { s.aquarium=true; send(s.ws,{type:'aquarium-enter',name:s.name,token:s.token});send(s.ws,aquarium.snapshot(s.name)); }
const aquariumTimer=setInterval(()=>{aquarium.tick();for(const s of sessions.values())if(s.aquarium&&s.ws)send(s.ws,aquarium.snapshot(s.name));},100);
aquariumTimer.unref();
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://room');
  const room=url.pathname==='/api/tournaments' ? rooms.tournament : url.pathname==='/api/cash' ? rooms.cash : rooms.normal;
  room.handleHttp(req,res);
});
wss=new WebSocketServer({server,maxPayload:8192});
wss.on('connection',ws=>{
  let session=null; ws.isAlive=true;ws.on('pong',()=>{ws.isAlive=true;});send(ws,lobby());
  const error=msg=>send(ws,{type:'error',msg});
  ws.on('message',raw=>{
    let m;try{m=JSON.parse(raw);}catch{return error('消息格式无效');}
    if(!m||typeof m!=='object'||Array.isArray(m))return;
    if(session&&session.ws!==ws)return error('会话已在其他页面恢复');
    if(m.type==='join') {
      if(session)return error('当前连接已有角色');
      if(String(m.password||'')!==PASSWORD)return error('房间口令错误');
      if(!NAMES.includes(m.name))return error('请选择有效角色');
      if([...sessions.values()].some(s=>s.name===m.name))return error('该角色已在大厅或牌桌');
      session={token:crypto.randomBytes(16).toString('hex'),name:m.name,ws,room:null,bridge:null,roomToken:null,timer:null};
      sessions.set(session.token,session);hall(session);broadcastLobby();return;
    }
    if(m.type==='rejoin') {
      if(session)return error('当前连接已有角色');
      const recovered=sessions.get(String(m.token||''));
      if(!recovered){send(ws,{type:'error',code:'SESSION_EXPIRED',msg:'会话已失效，请重新选择角色'});return;}
      if(recovered.aquarium)aquarium.control(recovered.name,false);
      session=recovered;const old=session.ws;session.ws=ws;clearTimeout(session.timer);
      if(old&&old!==ws){send(old,{type:'kicked',code:'SESSION_REPLACED',reason:'角色已在另一个页面恢复'});old.close();}
      if(session.room) {
        const token=session.roomToken;session.bridge=new RoomSocket(session);rooms[session.room].connect(session.bridge);
        session.bridge.message({type:'rejoin',token});
      }else if(session.aquarium)showAquarium(session);else hall(session);
      broadcastLobby();return;
    }
    if(!session)return error('请先选择角色进入大厅');
    if(m.type==='enter-aquarium') {
      if(session.room)return error('请先返回大厅');
      showAquarium(session);return;
    }
    if(m.type==='aquarium-control'||m.type==='aquarium-move') {
      if(!session.aquarium)return error('请先进入鱼缸');
      try { if(m.type==='aquarium-control')aquarium.control(session.name,m.enabled);else aquarium.move(session.name,m.x,m.y,m.target);send(ws,aquarium.snapshot(session.name)); }
      catch(e){error(e.message);}return;
    }
    if(m.type==='aquarium-feed') {
      if(!session.aquarium)return error('请先进入鱼缸');
      try { aquarium.feed(session.name,m);send(ws,aquarium.snapshot(session.name)); }
      catch(e) { error(e.code ? '鱼缸存档无法保存，请稍后重试' : e.message); }
      return;
    }
    if(m.type==='enter-room') {
      if(session.room||session.aquarium)return error('请先返回大厅');
      if(!Object.hasOwn(rooms,m.room))return error('模式无效');
      session.room=m.room;session.bridge=new RoomSocket(session);rooms[m.room].connect(session.bridge);
      session.bridge.message({type:'join',name:session.name,password:PASSWORD});broadcastLobby();return;
    }
    if(m.type==='return-hall'||m.type==='tournament-confirm') {
      if(m.type==='tournament-confirm' && (session.room!=='tournament'||rooms.tournament.summary().tournamentStatus!=='finished'))return error('请在锦标赛结束后确认名次');
      if(session.bridge)session.bridge.message({type:'leave'});else hall(session);
      broadcastLobby();return;
    }
    if(m.type==='leave') {
      if(session.bridge)session.bridge.message({type:'leave'});
      if(session.aquarium)aquarium.control(session.name,false);
      clearTimeout(session.timer);sessions.delete(session.token);session=null;send(ws,{type:'logged-out'});broadcastLobby();return;
    }
    if(session.bridge)session.bridge.message(m);else error('请先选择模式');
  });
  ws.on('close',()=>{
    if(!session||session.ws!==ws)return;
    if(session.aquarium)aquarium.control(session.name,false);
    session.ws=null;session.bridge?.close();expireHall(session);broadcastLobby();
  });
  ws.on('error',()=>{});
});
const heartbeat=setInterval(()=>{for(const ws of wss.clients){if(!ws.isAlive){ws.terminate();continue;}ws.isAlive=false;ws.ping();}},30000);heartbeat.unref();
server.on('close',()=>{clearInterval(aquariumTimer);clearInterval(heartbeat);for(const room of Object.values(rooms))room.close();for(const s of sessions.values())clearTimeout(s.timer);});
server.listen(Number(process.env.PORT||8080),process.env.HOST||'0.0.0.0',()=>console.log('德州扑克大厅已启动: http://localhost:'+server.address().port));
