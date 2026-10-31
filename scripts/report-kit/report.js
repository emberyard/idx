(function(){
var doc=document,root=doc.documentElement;
var radios=doc.querySelectorAll('.theme input');
radios.forEach(function(r){
  r.checked=r.value===root.getAttribute('data-theme');
  r.addEventListener('change',function(){
    if(!r.checked)return;
    root.setAttribute('data-theme',r.value);
    try{localStorage.setItem('idx-report-theme',r.value)}catch(e){}
  });
});
doc.querySelectorAll('table.sortable').forEach(function(t){
  var heads=t.querySelectorAll('thead th');
  heads.forEach(function(th,i){
    var b=th.querySelector('.sort');
    if(!b)return;
    b.addEventListener('click',function(){
      var dir=th.getAttribute('aria-sort')==='ascending'?'descending':'ascending';
      heads.forEach(function(h){h.removeAttribute('aria-sort')});
      th.setAttribute('aria-sort',dir);
      var num=th.getAttribute('data-type')==='number';
      var body=t.tBodies[0],rows=Array.prototype.slice.call(body.rows);
      function val(r){var c=r.cells[i],v=c.getAttribute('data-v');if(v===null)v=c.textContent;return num?(v===''?-Infinity:parseFloat(v)):v.toLowerCase()}
      rows.sort(function(a,b){var x=val(a),y=val(b);var c=x<y?-1:x>y?1:0;return dir==='ascending'?c:-c});
      rows.forEach(function(r){body.appendChild(r)});
    });
  });
});
var links=doc.querySelectorAll('.nav a[href^="#"]');
if('IntersectionObserver' in window){
  var io=new IntersectionObserver(function(es){
    es.forEach(function(e){
      if(!e.isIntersecting)return;
      links.forEach(function(a){a.removeAttribute('aria-current')});
      var a=doc.querySelector('.nav a[href="#'+e.target.id+'"]');
      if(a)a.setAttribute('aria-current','true');
    });
  },{rootMargin:'-20% 0px -70% 0px'});
  doc.querySelectorAll('main section[id]').forEach(function(s){io.observe(s)});
}
})();
