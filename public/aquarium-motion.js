(function(root) {
  'use strict';
  function foodPosition(food, time) {
    const age = Math.max(0, time - food.createdAt);
    const progress = Math.min(1, age / 2600);
    return { x: food.x + Math.sin(progress * Math.PI * 2) * .012 * (1 - progress), y: .025 + (food.y - .025) * progress, age };
  }
  // Stable heading with a deliberate half-turn, rather than squeezing through zero width.
  function turnPose(state, angle, dt, reduced=false) {
    const horizontal=Math.cos(angle),wanted=horizontal>.35?1:horizontal<-.35?-1:state.face;
    if(reduced){state.face=wanted;state.elapsed=null;state.wait=0;}
    else if(state.elapsed!=null){state.elapsed+=dt;if(state.elapsed>=560){state.face=state.target;state.elapsed=null;state.wait=0;}}
    else if(wanted!==state.face){state.wait=(state.wait||0)+dt;if(state.wait>=120){state.target=wanted;state.elapsed=0;state.wait=0;}}
    else state.wait=0;
    const progress=state.elapsed==null?0:state.elapsed/560;
    const arc=Math.sin(progress*Math.PI),front=arc**4;
    return {face:progress>=.5?state.target:state.face,width:1-.22*arc,bank:arc*.2,front,slowing:1-.45*arc};
  }
  const api = { foodPosition, turnPose };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AquariumMotion = api;
})(typeof window === 'undefined' ? globalThis : window);
