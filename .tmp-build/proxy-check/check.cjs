const {chromium}=require('../../frontend/node_modules/playwright')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const assert=require('node:assert/strict')
;(async()=>{
 let input='';for await(const chunk of process.stdin) input+=chunk
 const data=JSON.parse(input.trim())
 const dotnet=spawn('dotnet',['.tmp-build/proxy-check/bin/Debug/net8.0/Verify.dll'],{
   env:{...process.env,...data.settings},windowsHide:true,stdio:['pipe','pipe','pipe']})
 dotnet.stderr.on('data',d=>{const msg=d.toString().match(/(?:[a-zA-Z0-9]+\.)+[a-zA-Z0-9]+Exception/g); if(msg) console.log('Test host error',msg[0])})
 const lines=createInterface({input:dotnet.stdout})[Symbol.asyncIterator]()
 const next=async()=>{const line=await lines.next(); if(line.done)throw Error('TestHost ended');return JSON.parse(line.value)}
 let browser
 try{
  dotnet.stdin.write(data.key+'\n')
  const info=await next()
  browser=await chromium.launch({headless:true})
  for (const role of ['audit','appeal']){
    const page=await browser.newPage({viewport:{width:780,height:700}})
    page.setDefaultTimeout(20000)
    let cors=false, calls=0, received=0, responseOk=false, wrong=false
    page.on("console",m=>{if(m.text().includes('CORS policy'))cors=true})
    page.on("pageerror",e=>console.log('Page error',e.name))
    await page.route('**/src/main.tsx*', async route=>{
      const res=await route.fetch();const js=await res.text();
      const react=js.match(/"(\/node_modules\/\.vite\/deps\/react\.js[^"]*)"/)[1]
      const client=js.match(/"(\/node_modules\/\.vite\/deps\/react-dom_client\.js[^"]*)"/)[1]
      await route.fulfill({contentType:'text/javascript',body:`
       import React from "${react}";
       import client from "${client}";
       import {ReviewAnswer} from "/src/pages/lecturer/ReviewAnswer.tsx";
       import "/src/index.css";
       const root=client.createRoot(document.getElementById("root"));
       window.mount=(info,role)=>{
         const item={submissionId:info.sub,examQuestionId:'test',orderIndex:1,questionContent:'Test',transcriptWhisper:null,answerStatus:'RECORDED',audioR2Url:info.url,criterionDetails:[],timelineMarkers:[],maxPoints:2,aiScore:7,weightedAiScore:1.4}
         const candidate={ticketId:info.ticket,studentCode:'DEMO',seatNumber:1,mainSubmissions:[item],followUpItems:[]}
         root.render(React.createElement(ReviewAnswer,{activeSub:item,activeCandidate:candidate,mainSubmissions:[item],embedded:true,enableKeyboardShortcuts:true,showFinal:role==='appeal',parentQuestion:role==='appeal'?item:null,activeMaxPoints:2,onPartChange:()=>{}}))
       };`})
    })
    await page.route('**/api/**',async r=>{
      const u=new URL(r.request().url())
      if(u.pathname!=='/api/v1/official-exams/tickets/'+info.ticket+'/audio-stream'||u.searchParams.get('submissionId')!==info.sub||[...u.searchParams.keys()].length!==1){wrong=true;return r.abort()}
      calls++
      dotnet.stdin.write(JSON.stringify({path:u.pathname+u.search,role})+'\n')
      const res=await next()
      const body=Buffer.from(res.data,'base64')
      received=body.length
      responseOk=res.status===200 && res.mime==='audio/webm' && res.noStore
      console.log(role,'API',res.status,'no-store',res.noStore,'mime',res.mime,'bytes',received)
      await r.fulfill({status:res.status,contentType:res.mime,body})
    })
    await page.goto('http://localhost:5173/')
    await page.waitForFunction(()=>!!window.mount)
    await page.evaluate(([i,r])=>window.mount(i,r),[info,role])
    await page.getByRole('slider',{name:'Tua trên sóng âm'}).waitFor({state:'attached'})
    await page.waitForFunction(()=>{const c=document.querySelector('canvas');return c&&c.clientWidth>0&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v>0)})
    assert.ok(cors && responseOk && !wrong && received===data.size && calls===1)
    await page.locator('audio').evaluate(a=>{a.muted=true})
    await page.getByRole('button',{name:'Phát bản ghi âm',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('audio').currentTime>0.02)
    console.log(role, 'direct CORS blocked, one fallback request, waveform drawn and muted playback OK')
    await page.close()
  }
 }finally{if(browser)await browser.close();dotnet.stdin.end();dotnet.kill()}
})().catch(e=>{console.log('Test failed',e.name,String(e.message).split('\n')[0].replace(/https?:\S+/g,'[url]').slice(0,100));process.exitCode=1})