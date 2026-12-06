const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');

async function bundle(enabled) {
  return (await esbuild.build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Orders from './src/pages/Portal/AdminSection/OrdersList'; import CustomerOrders from './src/pages/Portal/OrdersTab';
    window.qa={writes:0,movements:[],photos:[],order:{id:'order-qa',orderNoShort:'PHOTO-TEST',status:'pending',customerName:'Test customer',customerEmail:'customer@example.test',deliveryMethod:'pickup',totals:{total:240,currency:'GBP',deliveryFee:0},items:[{inventoryItemId:'coffee',varietyName:'Test coffee',bags:1,bagKg:24,unitPricePerKg:10,lineSubtotal:240}]}};
    const root=createRoot(document.getElementById('root'));root.render(<Orders/>);window.showCustomer=()=>root.render(<CustomerOrders orders={[window.qa.order]} loading={false}/>);`, resolveDir: root, loader:'tsx' },
    bundle:true,write:false,jsx:'automatic',define:{'import.meta.env.VITE_ORDER_PHOTOS_ENABLED':JSON.stringify(enabled?'true':'false'),'import.meta.env.VITE_FULL_ENDPOINT':JSON.stringify('https://api.example.test')},
    plugins:[{name:'fixtures',setup(build){
      build.onResolve({filter:/^firebase\/(firestore|auth)$|utils\/(inventoryStock|auditLog)$/},args=>({path:args.path,namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:
        args.path.endsWith('auth')?'export const getAuth=()=>({currentUser:{uid:"admin-qa",email:"admin@example.test",getIdToken:async()=>"qa-token"}});':
        args.path.endsWith('auditLog')?'export const writeAuditLog=async()=>{};export const auditErrorMessage=(error,fallback)=>error.message||fallback;':
        args.path.endsWith('inventoryStock')?'export const applyInventoryOutForSource=async data=>{if(data.lines.length)window.qa.movements.push("out")};export const reverseInventoryOutForSource=async data=>{if(data.lines.length)window.qa.movements.push("reverse")};':
        `export const getFirestore=()=>({});export const collection=(_, ...parts)=>parts.join('/');export const query=ref=>ref;export const orderBy=()=>({});export const doc=(_,name,id)=>({name,id});export const onSnapshot=(ref,next)=>{const notify=()=>next({exists:()=>true,data:()=>window.qa.order});queueMicrotask(notify);window.addEventListener('qa-order-change',notify);return()=>window.removeEventListener('qa-order-change',notify)};export const getDocs=async()=>({forEach:callback=>callback({id:'order-qa',exists:()=>true,data:()=>window.qa.order})});export const updateDoc=async(ref,data)=>{window.qa.writes++;Object.assign(window.qa.order,data);window.dispatchEvent(new Event('qa-order-change'))};export const serverTimestamp=()=>new Date().toISOString();export const deleteDoc=async()=>{};export const runTransaction=async()=>{};export const Timestamp={now:()=>new Date()};`,loader:'js',resolveDir:root}));
    }}],
  })).outputFiles[0].text;
}
(async()=>{
  const sources=['src/pages/Portal/AdminSection/OrdersList.tsx','src/components/OrderDispatchPhotos.tsx'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n');
  const css=(await postcss([tailwind({content:[{raw:sources,extension:'tsx'}]})]).process('@tailwind base;@tailwind utilities;',{from:undefined})).css;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    for(const enabled of [false,true]){
      const page=await browser.newPage({viewport:{width:1280,height:900}});
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      const state={photos:[],calls:[],legacy:[],failUpload:false,failNotify:false,uploads:new Map(),photoNotifications:0};
      await page.route('https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/OrderPhotos/**', async route=>{
        const request=route.request();
        assert.equal(request.headers().authorization,undefined,'Firebase token must never reach S3');
        assert.equal(request.method(),'GET');
        const id=new URL(request.url()).pathname.split('/').at(-1).replace(/\.jpg$/,'');
        return route.fulfill({contentType:'image/jpeg',body:state.uploads.get(id)});
      });
      await page.route('http://127.0.0.1:5189/**',route=>route.fulfill({contentType:'text/html',body:`<style>${css}</style><div id="root"></div>`}));
      await page.route('https://api.example.test/**',async route=>{
        const request=route.request(), url=new URL(request.url()), method=request.method();
        if(method==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,PUT,POST'}});
        state.calls.push({path:url.pathname,method});
        assert.equal(request.headers().authorization,'Bearer qa-token');
        const respond=(body,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)});
        if(url.pathname.startsWith('/email/')){
          const data=request.postDataJSON();
          assert.equal(url.pathname,'/email/sendCustomEmail');
          assert.deepEqual(Object.keys(data).sort(),['html','recipientEmail','subject']);
          state.legacy.push(data);
          if(data.html.includes('Your order photo')){state.photoNotifications++;assert.match(data.html,/<img src="https:\/\/caribbeangoods-content-s3\.s3/);assert.match(data.html,/Portal\?tab=my-orders/);}
          return respond(state.failNotify?{message:'SES rejected'}:{ok:true},state.failNotify?502:200);
        }
        assert.equal(url.pathname,'/s3/uploadOrderPhoto');assert.equal(method,'PUT');
        const data=request.postDataJSON();
        if(data.fileContent){
          if(state.failUpload)return respond({message:'Upload rejected'},503);
          assert.equal(data.contentType,'image/jpeg');
          state.uploads.set(data.photoId,Buffer.from(data.fileContent.split(',')[1],'base64'));
          state.photos.push({id:data.photoId});
        }
        return respond({fileKey:`OrderPhotos/${data.photoId}.jpg`,s3Url:`https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/OrderPhotos/${data.photoId}.jpg`});
      });
      await page.goto('http://127.0.0.1:5189');
      await page.addScriptTag({content:await bundle(enabled)});
      await page.getByRole('button',{name:/Order #PHOTO-TEST/}).click();
      const open=async status=>{await page.getByTitle('Update status',{exact:true}).selectOption(status);await page.getByRole('dialog').waitFor();};
      const confirm=async()=>{await page.getByRole('checkbox',{name:'I understand and want to proceed.'}).check();await page.getByRole('button',{name:'Confirm',exact:true}).click();};
      const photoInput=()=>page.getByLabel('Choose photo',{exact:true});
      const choose=async()=>{
        const bytes=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=800;c.height=450;const x=c.getContext('2d');x.fillStyle='#174b3d';x.fillRect(0,0,800,450);x.fillStyle='white';x.font='32px sans-serif';x.fillText('Order photo / QA',40,230);return c.toDataURL('image/png').split(',')[1];});
        await photoInput().setInputFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')});
        await page.getByAltText('Order photo preview').waitFor();
      };
      await open('handoff');
      if(!enabled){
        assert.equal(await photoInput().count(),0);await confirm();await page.getByRole('dialog').waitFor({state:'detached'});
        assert.deepEqual(Object.keys(state.legacy[0]).sort(),['html','recipientEmail','subject']);
        assert.equal(state.calls.length,1);
        console.log('PASS: disabled feature preserves old email payload and has no photo API traffic');
      }else{
        await choose();
        await page.screenshot({path:path.join(root,'tmp/order-photo-desktop.png')});
        await page.setViewportSize({width:390,height:844});
        await page.screenshot({path:path.join(root,'tmp/order-photo-mobile.png')});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        const dialogBox=await page.getByRole('dialog').boundingBox();assert.ok(dialogBox.x>=0&&dialogBox.x+dialogBox.width<=390);
        state.failUpload=true;await confirm();await page.getByText(/Status was not updated. Upload rejected/).waitFor();
        assert.equal(await page.evaluate(()=>window.qa.writes),0);
        assert.equal(await page.evaluate(()=>window.qa.movements.length),0);
        state.failUpload=false;state.failNotify=true;await page.getByRole('button',{name:'Confirm',exact:true}).click();
        await page.getByRole('dialog').waitFor({state:'detached'});
        await page.getByText(/Order updated and photo saved, but/).waitFor();
        const photoId=state.photos[0].id;
        assert.equal(await page.evaluate(()=>window.qa.writes),1);
        await page.getByRole('button',{name:'Enlarge order photo',exact:true}).click();
        await page.getByRole('dialog',{name:'Order photo preview',exact:true}).waitFor();
        assert.equal(await page.getByAltText('Order photo enlarged').evaluate(img=>img.complete&&img.naturalWidth>0),true);
        await page.keyboard.press('Escape');await page.getByRole('dialog',{name:'Order photo preview',exact:true}).waitFor({state:'detached'});
        state.failNotify=false;
        assert.equal(await page.evaluate(()=>window.qa.writes),1);
        assert.equal(await page.evaluate(()=>window.qa.movements.length),1);
        await open('completed');assert.equal(await photoInput().count(),0);await confirm();await page.getByRole('dialog').waitFor({state:'detached'});
        assert.equal(await page.evaluate(()=>window.qa.order.activeDispatchPhotoId),photoId);
        assert.equal(await page.evaluate(()=>window.qa.movements.length),1);
        assert.equal(state.legacy.length,2);
        await open('processing');await confirm();await page.getByRole('dialog').waitFor({state:'detached'});
        assert.equal(await page.evaluate(()=>window.qa.order.activeDispatchPhotoId),null);
        assert.equal(state.photos.length,1);
        assert.deepEqual(await page.evaluate(()=>window.qa.movements),['out','reverse']);
        await open('handoff');await page.getByRole('checkbox',{name:/Send status notification/}).uncheck();await confirm();await page.getByRole('dialog').waitFor({state:'detached'});
        assert.equal(await page.evaluate(()=>window.qa.order.activeDispatchPhotoId),null);
        assert.equal(state.photos.length,1);
        assert.equal(state.photoNotifications,1);
        await open('processing');await confirm();await page.getByRole('dialog').waitFor({state:'detached'});
        await open('handoff');await choose();await confirm();await page.getByRole('dialog').waitFor({state:'detached'});
        assert.equal(state.photoNotifications,2);assert.match(state.legacy.at(-1).html,/Your order photo/);
        await open('processing');await confirm();await page.getByRole('dialog').waitFor({state:'detached'});
        await open('handoff');await choose();await page.getByRole('checkbox',{name:/Send status notification/}).uncheck();await confirm();await page.getByRole('dialog').waitFor({state:'detached'});
        assert.equal(state.photos.length,3);
        const stored=await page.evaluate(()=>window.qa.order.preparationPhotos);
        assert.equal(stored.length,3);assert.notEqual(stored[1].cycleId,stored[0].cycleId);
        assert.equal(state.photoNotifications,2);
        await page.evaluate(()=>window.showCustomer());
        await page.getByText('Order #PHOTO-TEST',{exact:true}).click();
        await page.getByRole('region',{name:'Current order photo'}).waitFor();
        await page.getByAltText('Order preparation').waitFor();
        for(const width of [1280,390]){
          await page.setViewportSize({width,height:844});
          await page.getByRole('button',{name:'Enlarge order photo',exact:true}).click();
          const preview=page.getByRole('dialog',{name:'Order photo preview',exact:true});await preview.waitFor();
          await page.getByAltText('Order photo enlarged').evaluate(img=>img.decode());
          const box=await preview.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);
          await page.screenshot({path:path.join(root,`tmp/order-photo-customer-${width}.png`)});
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
          await page.getByRole('button',{name:'Close photo',exact:true}).click();await preview.waitFor({state:'detached'});
        }
        await page.evaluate(()=>{window.qa.order.status='processing';window.qa.order.activeDispatchPhotoId=null;window.dispatchEvent(new Event('qa-order-change'));});
        await page.getByRole('region',{name:'Current order photo'}).waitFor({state:'detached'});
        assert.ok(!state.calls.some(call=>call.path==='/s3/media'));
        console.log('PASS: simple upload, saved order history, HTML email, admin/customer preview modal, completion, reversal, re-dispatch, and optional photo/email');
      }
      assert.deepEqual(errors,[]);await page.close();
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
