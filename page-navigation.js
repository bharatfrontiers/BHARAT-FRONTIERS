(function(){
"use strict";
const pages=[
{path:"/index.html",label:"Home"},
{path:"/Articles/index.html",label:"Knowledge Library"},
{path:"/Articles/category.html",label:"Topics"},
{path:"/Columns/index.html",label:"Columns"},
{path:"/Journals/index.html",label:"Journals"},
{path:"/Newsletters/index.html",label:"Newsletters"},
{path:"/Digital-Edition/index.html",label:"Digital Edition archive"},
{path:"/Digital-Edition/current.html",label:"Current Edition"},
{path:"/Digital-Edition/edition.html",label:"E-paper"},
{path:"/Pages/about.html",label:"About"},
{path:"/Pages/authors.html",label:"Authors"},
{path:"/Pages/editorial-standards.html",label:"Editorial Standards"},
{path:"/Pages/corrections.html",label:"Corrections"},
{path:"/Pages/grievance.html",label:"Reader Grievances"},
{path:"/Pages/copyright.html",label:"Copyright"},
{path:"/Pages/privacy.html",label:"Privacy"},
{path:"/Pages/terms.html",label:"Terms"},
{path:"/Pages/policies.html",label:"Policies"},
{path:"/Pages/contact.html",label:"Contact"}
];
const path=location.pathname.replace(/\\/g,"/").replace(/\/$/,"/index.html");
const current=pages.findIndex(p=>p.path===path);
const style=document.createElement("style");
style.textContent=".bf-page-navigation{max-width:1180px;margin:38px auto 0;padding:22px 24px;border-top:1px solid #d8d5ce;display:flex;align-items:center;justify-content:space-between;gap:16px;font-family:Arial,sans-serif}.bf-page-navigation a{display:flex;align-items:center;gap:10px;max-width:48%;padding:12px 16px;border:1px solid #d8d5ce;background:#fff;color:#23343d;text-decoration:none;font-size:13px;font-weight:700;line-height:1.4;transition:background .18s,border-color .18s}.bf-page-navigation a:hover{background:#fff8f1;border-color:#bd6b32}.bf-page-navigation a[aria-disabled=true]{visibility:hidden}.bf-page-navigation a span{display:block;color:#9b5427;font-size:10px;letter-spacing:.12em;text-transform:uppercase}.bf-page-navigation .bf-next{text-align:right;margin-left:auto}@media(max-width:600px){.bf-page-navigation{padding:18px 14px;gap:8px}.bf-page-navigation a{padding:10px;font-size:12px}.bf-page-navigation a span{font-size:9px}}";
document.head.appendChild(style);

// Add Education immediately after Home in every public primary navigation.
function ensureEducationTab(){
 const educationPage=path.startsWith("/Education/");
 document.querySelectorAll(".navigation-inner,.main-nav,.site-nav").forEach(nav=>{
  const links=[...nav.querySelectorAll("a")];
  const home=links.find(a=>a.textContent.trim().toLowerCase()==="home");
  if(!home)return;
  let education=links.find(a=>a.textContent.trim().toLowerCase()==="education" || (a.getAttribute("href")||"").toLowerCase().includes("/education"));
  if(!education){
   education=document.createElement("a");
   education.href="/Education/";
   education.textContent="Education";
   home.insertAdjacentElement("afterend",education);
  }else education.href="/Education/";
  if(educationPage){
   education.classList.add("active");
   education.setAttribute("aria-current","page");
  }
 });
}
ensureEducationTab();
function addNavigation(previous,next){
 if(document.querySelector(".bf-page-navigation"))return;
 const nav=document.createElement("nav");nav.className="bf-page-navigation";nav.setAttribute("aria-label","Page navigation");
 const make=(item,direction,cls)=>{const a=document.createElement("a");a.className=cls||"";if(!item){a.setAttribute("aria-disabled","true");a.tabIndex=-1;a.href="#";a.innerHTML=direction==="previous"?"←<span>Previous</span>":"<span>Next</span>→";return a;}a.href=item.href||item.path;a.innerHTML=direction==="previous"?"← <span>Previous<br>"+item.label+"</span>":"<span>Next<br>"+item.label+"</span> →";return a;};
 nav.append(make(previous,"previous","bf-previous"),make(next,"next","bf-next"));
 const footer=document.querySelector("footer.site-footer")||document.querySelector("footer")||document.body;
 footer.parentNode.insertBefore(nav,footer);
}
if(path==="/Articles/article.html"){
 const slug=new URLSearchParams(location.search).get("slug");
 fetch("/api/articles?limit=500&offset=0").then(r=>{if(!r.ok)throw Error("Article list unavailable");return r.json();}).then(data=>{
  const list=Array.isArray(data.articles)?data.articles:[];
  const i=list.findIndex(a=>a.slug===slug);
  if(i<0){addNavigation({href:"/Articles/index.html",label:"Knowledge Library"},{href:"/Articles/index.html",label:"Knowledge Library"});return;}
  const item=a=>({href:"/Articles/article.html?slug="+encodeURIComponent(a.slug),label:a.title||"Article"});
  addNavigation(i<list.length-1?item(list[i+1]):{href:"/Articles/index.html",label:"Knowledge Library"},i>0?item(list[i-1]):{href:"/Articles/index.html",label:"Knowledge Library"});
 }).catch(()=>addNavigation({href:"/Articles/index.html",label:"Knowledge Library"},{href:"/Articles/index.html",label:"Knowledge Library"}));
}else if(current>=0){
 addNavigation(current>0?pages[current-1]:null,current<pages.length-1?pages[current+1]:null);
}else{
 addNavigation({href:"/Articles/index.html",label:"Knowledge Library"},{href:"/Digital-Edition/index.html",label:"Digital Edition"});
}
})();