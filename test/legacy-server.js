'use strict';
const http=require('node:http'); const {WebSocketServer}=require('ws'); const {createRoom}=require('../room');
const room=createRoom({dataDir:process.env.DATA_DIR}); const server=http.createServer(room.handleHttp);
const wss=new WebSocketServer({server,maxPayload:8192}); wss.on('connection',ws=>room.connect(ws));
server.on('close',()=>room.close());server.listen(Number(process.env.PORT||0),()=>console.log('http://localhost:'+server.address().port));
