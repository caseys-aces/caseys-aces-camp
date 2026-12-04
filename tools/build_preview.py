"""Builds preview.html: a self-contained, browser-only demo of the site
(family form + Casey's admin view) for sharing a clickable preview.
Nothing in the preview is sent anywhere; it keeps data in that browser only.
Run: python3 tools/build_preview.py
"""
import json, pathlib, re

root = pathlib.Path(__file__).resolve().parent.parent
cfg = json.loads((root / 'config.json').read_text())
pricing = (root / 'public/pricing.js').read_text() + '\n' + (root / 'public/waiver.js').read_text()
index = (root / 'public/index.html').read_text()
admin = (root / 'public/admin.html').read_text()

demo_js = r"""
window.CAMP_DEMO_CONFIG = prepareConfig(__CFG__);
(function(){
  var KEY='camp-preview-v2', mem=null;
  function load(){ try{ var v=localStorage.getItem(KEY); if(v) return JSON.parse(v); }catch(e){} return mem; }
  function save(d){ mem=d; try{ localStorage.setItem(KEY, JSON.stringify(d)); }catch(e){} }
  function seed(){
    var C=window.CAMP_DEMO_CONFIG, regs=[], id=0;
    function add(p, member, kids, status, code){
      var price=priceRegistration(C, member, kids, code); id++;
      regs.push({id:id, created_at:new Date(Date.now()-id*86400000*3).toISOString(), status:status, total:price.total,
        data:{parent:p, isMember:member, campers:kids, emergency:{name:'Sample contact',phone:'555-0100'}, photoRelease: id!==2},
        enrollments:price.lines.map(function(l){return {camper_index:l.camperIndex, week_id:l.weekId, option_id:l.optionId, amount:l.base};})});
    }
    add({firstName:'Dana',lastName:'Rivera',email:'dana@example.com',phone:'555-0142'}, true,
      [{firstName:'Mia',lastName:'Rivera',dob:'2017-04-02',gender:'Female',allergies:'Peanuts (EpiPen in backpack)',weeks:[{weekId:'wk1',optionId:'5day'},{weekId:'wk2',optionId:'5day'}]},
       {firstName:'Leo',lastName:'Rivera',dob:'2019-09-20',gender:'Male',weeks:[{weekId:'wk1',optionId:'5day'}]}], 'paid');
    add({firstName:'Sam',lastName:'Okafor',email:'sam@example.com',phone:'555-0177'}, false,
      [{firstName:'Ada',lastName:'Okafor',dob:'2016-01-11',gender:'Female',weeks:[{weekId:'s2wk3',optionId:'4day'},{weekId:'s2wk5',optionId:'5day'}]}], 'unpaid', 'CASEYSACES');
    add({firstName:'Jo',lastName:'Chen',email:'jo@example.com',phone:'555-0119'}, false,
      [{firstName:'Max',lastName:'Chen',dob:'2018-07-30',gender:'Male',weeks:[{weekId:'wk1',optionId:'4day'}]}], 'paid');
    return {regs:regs, next:id+1};
  }
  function db(){ var d=load(); if(!d){ d=seed(); save(d); } return d; }
  function cfgWithSpots(){
    var C=window.CAMP_DEMO_CONFIG, taken={};
    db().regs.forEach(function(r){ if(r.status==='cancelled') return; r.enrollments.forEach(function(e){ taken[e.week_id]=(taken[e.week_id]||0)+1; }); });
    return Object.assign({}, C, {paymentMode:'offline', weeks:C.weeks.map(function(w){ return Object.assign({}, w, {spotsLeft:Math.max(0,w.capacity-(taken[w.id]||0))}); })});
  }
  window.CAMP_DEMO_API = {
    config: function(){ return Promise.resolve(cfgWithSpots()); },
    register: function(b){
      var e=[];
      if(!b.parent.firstName||!b.parent.lastName) e.push('Parent name is required.');
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.parent.email||'')) e.push('A valid parent email is required.');
      if(!b.parent.phone) e.push('Parent cell phone is required.');
      if(!b.parent.address) e.push('Home address is required.');
      if(!b.emergency.name||!b.emergency.phone) e.push('An emergency contact name and phone are required.');
      b.campers.forEach(function(c,i){ var n=c.firstName||('Camper '+(i+1));
        if(!c.firstName||!c.lastName) e.push('Camper '+(i+1)+': first and last name are required.');
        if(!c.gender) e.push(n+': please choose a gender.');
        if(!c.dob) e.push(n+': date of birth is required.');
        if(!c.weeks.length) e.push(n+': pick at least one week.'); });
      if(!b.waiverAccepted) e.push('Please accept the participation waiver.');
      if(!b.refundAccepted) e.push('Please agree to the refund policy.');
      if(b.photoRelease!=='yes' && b.photoRelease!=='no') e.push('Please choose yes or no on the photo waiver.');
      b.photoRelease = b.photoRelease==='yes';
      if(!b.signatureImage) e.push('Please sign in the signature box.');
      if(!b.signature) e.push('Please type your full name as a signature.');
      var C=window.CAMP_DEMO_CONFIG, price=priceRegistration(C, b.isMember, b.campers, b.discountCode);
      if(!price.codeValid) e.push('That discount code isn\'t valid.');
      if(e.length) return Promise.resolve({ok:false, body:{errors:e}});
      var d=db(), id=d.next++;
      d.regs.unshift({id:id, created_at:new Date().toISOString(), status:'unpaid', total:price.total, data:b,
        enrollments:price.lines.map(function(l){return {camper_index:l.camperIndex, week_id:l.weekId, option_id:l.optionId, amount:l.base};})});
      save(d); return Promise.resolve({ok:true, body:{id:id, total:price.total, waiverUrl:window.CAMP_DEMO_API.waiverUrl(id)}});
    },
    list: function(){ return Promise.resolve({me:{id:0,name:'Owner (master password)',role:'full',owner:true}, config:cfgWithSpots(), registrations:db().regs, sheet:{connected:true, ok:true, at:new Date().toISOString()}}); },
    sync: function(){ return new Promise(function(r){ setTimeout(r, 700); }); },
    update: function(id, body){ var d=db(); d.regs.forEach(function(r){ if(r.id==id && body.status && r.status!==body.status){ (d.log=d.log||[]).unshift({at:new Date().toISOString(),who:'Owner (master password)',action:'Registration #'+r.id+' ('+r.data.parent.firstName+' '+r.data.parent.lastName+'): '+r.status+' to '+body.status}); r.status=body.status; } }); save(d); return Promise.resolve(); },
    waiverUrl: function(id){ var r=db().regs.filter(function(x){return x.id==id;})[0]; if(!r) return '#';
      return URL.createObjectURL(new Blob([waiverDoc(window.CAMP_DEMO_CONFIG, r)], {type:'text/html'})); },
    users: function(){ var d=db(); if(!d.users){ d.users=[{id:1,username:'casey',name:'Casey McAfee',role:'full',active:1,created_at:new Date().toISOString(),created_by:'Owner (master password)',last_login:new Date().toISOString()},
        {id:2,username:'coach.sam',name:'Coach Sam',role:'view',active:1,created_at:new Date().toISOString(),created_by:'Casey McAfee',last_login:null}]; d.log=[]; save(d); }
      return Promise.resolve({users:d.users, log:d.log}); },
    post: function(path, body){ var d=db(); d.users=d.users||[]; d.log=d.log||[];
      var m=path.match(/^users\/(\d+)(\/delete)?$/), now=new Date().toISOString();
      if(path==='users'){ if(!body.name||!body.username||String(body.password||'').length<8) return Promise.resolve({ok:false, body:{errors:['Fill in name, username and a password of 8+ characters.']}});
        d.users.push({id:Date.now(),username:body.username.toLowerCase(),name:body.name,role:body.role,active:1,created_at:now,created_by:'Owner (master password)',last_login:null});
        d.log.unshift({at:now,who:'Owner (master password)',action:'Added login "'+body.username.toLowerCase()+'" for '+body.name}); }
      else if(m){ d.users=d.users.filter(function(u){ if(u.id!=m[1]) return true; if(m[2]) { d.log.unshift({at:now,who:'Owner (master password)',action:'Removed login "'+u.username+'"'}); return false; }
          if(body.role) u.role=body.role; if(body.active!=null) u.active=body.active?1:0; d.log.unshift({at:now,who:'Owner (master password)',action:'Changed login "'+u.username+'"'}); return true; }); }
      save(d); return Promise.resolve({ok:true, body:{ok:true}}); },
    reset: function(){ try{ localStorage.removeItem(KEY); }catch(e){} mem=null; }
  };
})();
""".replace('__CFG__', json.dumps(cfg))

def inner(html, title):
    head_extra = html.split('<head>')[1].split('</head>')[0]
    head_extra = re.sub(r'<meta charset[^>]*>|<meta name="viewport"[^>]*>|<title>.*?</title>', '', head_extra)
    body = html.split('<body>')[1].split('</body>')[0]
    return head_extra, body

ih, ib = inner(index, '')
ib = ib.replace('<script src="pricing.js"></script>', '<script>' + pricing + '\n' + demo_js + '</script>')

ah, ab = inner(admin, '')
admin_bar = ('<div style="background:#d4e34a;color:#1d2a22;text-align:center;font:500 14px Inter,system-ui,sans-serif;padding:6px 16px">'
             "Preview of Casey's admin page, with sample families. Google Sheet sync and downloads work on the real site. "
             '<a href="#" onclick="location.reload();return false">Back to the family form</a> · '
             '<a href="#" onclick="CAMP_DEMO_API.reset();location.reload();return false">Reset preview</a></div>')
admin_doc = ('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Camp Admin</title>'
             + ah + '</head><body>' + admin_bar + '<script>' + pricing + demo_js + '</script>' + ab + '</body></html>')

page = ('<title>Camp Registration Preview</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n'
        + ih + ib +
        '<script>{ var ADMIN_DOC=' + json.dumps(admin_doc).replace('</', '<\\/') + ';\n'
        "document.getElementById('toAdmin').addEventListener('click', function(e){ e.preventDefault(); document.open(); document.write(ADMIN_DOC); document.close(); }); }</script>")
out = root / 'preview.html'
out.write_text(page)
print('wrote', out, len(page), 'bytes')
