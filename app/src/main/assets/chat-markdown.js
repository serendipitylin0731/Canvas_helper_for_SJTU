'use strict';
const ChatMarkdown = (() => {
  const md=window.markdownit({html:false,breaks:true}).disable('image');
  md.validateLink=url=>/^https:\/\//i.test(url);
  md.renderer.rules.link_open=(tokens,i,opts,env,self)=>{
    tokens[i].attrSet('rel','noopener noreferrer');tokens[i].attrSet('target','_blank');
    return self.renderToken(tokens,i,opts);
  };
  // Tokenize math before Markdown can consume its backslashes. Code spans and fences remain literal.
  md.inline.ruler.before('escape','course_math',(state,silent)=>{
    const from=state.pos, source=state.src;
    const open=['$$','\\[','\\(','$'].find(mark=>source.startsWith(mark,from));
    if(!open)return false;
    const close=({'\\[':'\\]','\\(':'\\)'})[open]||open;
    const start=from+open.length;
    let end=source.indexOf(close,start);
    while(end>start&&source[end-1]==='\\')end=source.indexOf(close,end+close.length);
    if(end<=start || (open==='$' && /\n/.test(source.slice(start,end))))return false;
    if(!silent){
      const token=state.push('course_math','',0);
      token.content=source.slice(start,end);token.block=open==='$$'||open==='\\[';
    }
    state.pos=end+close.length;return true;
  });
  md.renderer.rules.course_math=(tokens,i)=>window.katex.renderToString(tokens[i].content,{
    displayMode:tokens[i].block,trust:false,throwOnError:false,maxExpand:500,maxSize:30,output:'htmlAndMathml'
  });
  return {render:(node,source)=>{node.innerHTML=md.render(source);}};
})();
