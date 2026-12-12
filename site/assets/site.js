// Mobile menu, dropdowns, news filter, photo lightbox.
(function(){
  var toggle=document.querySelector('.menu-toggle'),nav=document.getElementById('site-nav');
  if(toggle){toggle.addEventListener('click',function(){var o=nav.classList.toggle('open');toggle.setAttribute('aria-expanded',o)})}
  document.querySelectorAll('.sub-toggle').forEach(function(b){b.addEventListener('click',function(){
    var s=b.nextElementSibling,o=s.classList.toggle('open');b.setAttribute('aria-expanded',o)})});

  // news filter + search
  var list=document.querySelectorAll('.post-list li[data-cat]');
  if(list.length){
    var cat='all',q='',search=document.querySelector('.search'),empty=document.querySelector('.empty');
    function apply(){var shown=0;
      list.forEach(function(li){var ok=(cat==='all'||li.dataset.cat===cat)&&(!q||li.dataset.text.indexOf(q)>-1);li.hidden=!ok;if(ok)shown++});
      document.querySelectorAll('.year-group').forEach(function(g){g.hidden=!g.querySelector('li:not([hidden])')});
      if(empty)empty.hidden=shown>0}
    document.querySelectorAll('.chip').forEach(function(c){c.addEventListener('click',function(){
      document.querySelectorAll('.chip').forEach(function(x){x.classList.remove('is-on')});c.classList.add('is-on');cat=c.dataset.filter;apply()})});
    if(search)search.addEventListener('input',function(){q=search.value.trim().toLowerCase();apply()});
  }

  // lightbox
  var links=[].slice.call(document.querySelectorAll('a[data-lightbox]')),lb=document.querySelector('.lightbox');
  if(!links.length||!lb)return;
  var img=lb.querySelector('img'),cap=lb.querySelector('figcaption'),i=0;
  function show(n){i=(n+links.length)%links.length;var a=links[i];img.src=a.href;
    var c=a.dataset.caption||((a.querySelector('img')||{}).alt)||'';img.alt=c;cap.textContent=c;lb.hidden=false}
  links.forEach(function(a,n){a.addEventListener('click',function(e){e.preventDefault();show(n)})});
  lb.querySelector('.lb-close').onclick=function(){lb.hidden=true};
  lb.querySelector('.lb-prev').onclick=function(){show(i-1)};
  lb.querySelector('.lb-next').onclick=function(){show(i+1)};
  lb.addEventListener('click',function(e){if(e.target===lb)lb.hidden=true});
  document.addEventListener('keydown',function(e){if(lb.hidden)return;
    if(e.key==='Escape')lb.hidden=true;if(e.key==='ArrowLeft')show(i-1);if(e.key==='ArrowRight')show(i+1)});
})();
