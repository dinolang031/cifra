import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { BarChart3, Share2, X } from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import { croatiaDateKey, challengeNumber, formatPrice, formatCroatianDayCount, loadState, parseGuess, saveState, newDaily, rolloverDaily, millisecondsUntilNextCroatiaDay, guestStorageKey, userStorageKey, remainingTimerMs, timedGameRedirectTarget, todayDailyEarnings, type AppState, type DailyProgress, type TimedDailyProgress, type TimedQuestion } from './lib/game'
import { authorizeBrowserClaimHandoff, fetchCloudSnapshot, fetchStorefrontLockState, fetchTodayGameplayMode, fetchTimedAttemptProgress, getOrCreateBrowserClaim, isDailyAttemptOwnedByAnotherAccount, parseBrowserClaimCredential, prepareBrowserAttempt, mergeCloudSnapshot, startTimedDailyAttempt, startTimedQuestion, submitTimedAnswer, expireTimedQuestion, submitTimedResult, updatePublicUsername, withAvailabilityNotice, type CloudSnapshot, type CloudTimedQuestion, type CloudGameplayMode, type StorefrontLockState } from './lib/cloud'
import { supabase } from './lib/supabase'
import { AuthDialog } from './components/AuthDialog'
import { CashRegister } from './components/CashRegister'
import { CheckoutReceipt, CustomerDisplay, FinalCheckoutReceipt, ReceiptPrinter, ResultClipboard, ShoppingBasketSummary, VirtualWallet } from './components/CheckoutExperience'
import { SceneNavigation } from './components/SceneNavigation'
import { StorefrontHome } from './components/StorefrontHome'
import { LoyaltyCardDialog } from './components/LoyaltyCardDialog'
import { StatisticsLedger } from './components/StatisticsLedger'
import { cashRegisterDisplayValue, confirmedCheckoutReward, summarizeTimedResult, type CheckoutRewardIntensity } from './lib/checkout'
import { playSound, playSoundEvent, readSoundPreference, setSoundPreference, SOUND_PREFERENCE_KEY, unlockAudio } from './lib/audio'
import { dailyTitleProgress, highestEarnedTitle } from './lib/titles'
import { publicPlayerName } from './lib/identity'
import './App.css'
import './components/StorefrontHome.css'
import './components/SceneNavigation.css'

const timedQuestionFromCloud=(question:CloudTimedQuestion):TimedQuestion=>({position:question.question_position,questionId:question.question_id,question:question.question_text,itemName:question.item_name,category:question.category,unit:question.unit,location:question.location,outcome:question.outcome,startedAt:question.started_at,deadlineAt:question.deadline_at,serverNow:question.server_now,guess:question.guess,actualPrice:question.actual_price,score:question.question_score,explanation:question.explanation,sourceName:question.source_name??null,sourceUrl:question.source_url??null})
const timedDailyFromCloud=(date:string,challengeId:string,isDemo:boolean,questions:CloudTimedQuestion[],completed:boolean,serverRoundTripMs:number):TimedDailyProgress=>({date,challengeId,ruleset:'timed-v1',isDemo,questions:questions.map(timedQuestionFromCloud),serverRoundTripMs,completed,updatedAt:Date.now()})
const projectTimedProgressToDaily=(daily:DailyProgress,progress:TimedDailyProgress):DailyProgress=>{
 const guesses=Array(5).fill(null) as (number|null)[]
 const scores=Array(5).fill(null) as (number|null)[]
 const actualPrices=Array(5).fill(0) as number[]
 const questionIds=Array.from({length:5},(_,index)=>progress.questions[index]?.questionId??`server-pending-${progress.date}-${index+1}`)
 for(const question of progress.questions){guesses[question.position-1]=question.guess;scores[question.position-1]=question.score;if(question.actualPrice!==null)actualPrices[question.position-1]=question.actualPrice}
 const latest=progress.questions[progress.questions.length-1]
 return {...daily,challengeId:progress.challengeId,questionIds,actualPrices,guesses,scores,index:Math.min(Math.max(0,progress.questions.length-1),4),revealed:Boolean(latest&&latest.outcome!=='active'),completed:progress.completed,updatedAt:progress.updatedAt}
}
const attemptStorageKey=(userId:string,date:string)=>`cifra-attempt:${userId}:${date}`
const storeAttemptToken=(userId:string,date:string,token:string)=>{
  try{
    sessionStorage.setItem(attemptStorageKey(userId,date),token)
    return true
  }catch{
    return false
  }
}
const readAttemptToken=(userId:string,date:string)=>{
  try{
    return sessionStorage.getItem(attemptStorageKey(userId,date))??''
  }catch{
    return ''
  }
}
const getErrorMessage=(error:unknown,fallback='')=>{
  if(typeof error==='string')return error
  if(typeof error==='object'&&error!==null&&
    'message' in error&&typeof error.message==='string'){
    return error.message
  }
  return fallback
}
const cloudErrorMessage=(error:unknown,fallback:string)=>{
  const message=getErrorMessage(error,fallback)
  const normalizedMessage=message.toLowerCase()
  if(message.includes('daily_attempt_owned_by_another_account'))return 'Današnji je pokušaj već povezan s drugim računom u ovom pregledniku. Prijavi se na račun kojim je izazov započet.'
  if(message.includes('daily_attempt_already_claimed'))return 'Današnji izazov već je započet u ovom pregledniku i nije dostupan kao novi pokušaj.'
  if(message.includes('daily_challenge_already_completed'))return 'Današnji izazov već je dovršen. Prikazujemo spremljeni rezultat.'
  if(message.includes('browser_claim_credential_stale'))return 'Sigurnosni ključ preglednika promijenjen je u drugoj kartici. Osvježi stranicu i pokušaj ponovno.'
  if(message.includes('browser_claim_expired_revoked_or_unbound')||message.includes('browser_claim_expired_or_revoked')||message.includes('browser_claim_revoked'))return 'Sigurnosni ključ ovog preglednika je istekao ili je opozvan. Napredak nije izbrisan; prijavi se računom koji je povezan s izazovom.'
  if(message.includes('browser_claim_binding_requires_authorized_handoff')||message.includes('browser_claim_handoff')||message.includes('browser_claim_not_bound_to_user'))return 'Promjena računa nije mogla biti sigurno potvrđena. Vrati se na prethodni račun i pokušaj ponovno.'
  if(message.includes('verified_questions_unavailable'))return 'Današnji izazov još nema dovoljno provjerenih pitanja. Pokušaj ponovno kasnije.'
  if(message.includes('demo_questions_unavailable'))return 'Današnji demo izazov nije dostupan. Pokušaj ponovno kasnije.'
  if(message.includes('timed_gameplay_required')||message.includes('legacy_attempt_requires_legacy_flow'))return 'Vremenski izazov još nije dostupan za ovaj datum. Pokušaj ponovno nakon početka novog dana.'
  if(message.includes('challenge_attempt_submitted_too_soon'))return 'Rezultat se može poslati nakon kratkog vremena provedenog u izazovu. Pričekaj nekoliko sekundi i pokušaj ponovno.'
  if(message.includes('challenge_attempt_expired'))return 'Pokušaj je istekao. Vrati se na početnu i ponovno pokreni današnji izazov.'
  if(message.includes('challenge_attempt_already_submitted'))return 'Današnji rezultat je već spremljen.'
  if(/failed to fetch|networkerror|load failed|fetch failed|network request failed/.test(normalizedMessage))return 'Veza s CIFRA poslužiteljem nije dostupna. Provjeri internetsku vezu i pokušaj ponovno.'
  if(typeof error==='object'&&error!==null&&'code' in error&&typeof error.code==='string'){
    return `Pogreška baze podataka (${error.code}): ${message}`
  }
  return message
}
function Modal({open,onClose}:{open:boolean;onClose:()=>void}){
 useEffect(()=>{
  if(!open)return
  const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')onClose()}
  document.addEventListener('keydown',onKey)
  document.body.style.overflow='hidden'
  return()=>{document.removeEventListener('keydown',onKey);document.body.style.overflow=''}
 },[open,onClose])
 if(!open)return null
 return <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
  <section className="modal" role="dialog" aria-modal="true" aria-labelledby="how-title" onMouseDown={event=>event.stopPropagation()}>
   <button className="modal-close" onClick={onClose} aria-label="Zatvori"><X/></button>
   <p className="eyebrow">Upute</p>
   <h2 id="how-title">Kako se igra?</h2>
   <ol className="steps">
    <li><span>01</span><div><strong>Pet artikala svaki dan</strong><p>Dnevni izazov donosi pet novih cijena za procjenu.</p></div></li>
    <li><span>02</span><div><strong>20 sekundi po artiklu</strong><p>Unesi procjenu prije isteka vremena.</p></div></li>
    <li><span>03</span><div><strong>Do 1.000 virtualnih eura po artiklu</strong><p>Što je procjena bliža stvarnoj cijeni, veća je zarada.</p></div></li>
    <li><span>04</span><div><strong>Do 5.000 virtualnih eura dnevno</strong><p>Svaki dnevni izazov ima najviše pet artikala.</p></div></li>
    <li><span>05</span><div><strong>Virtualni euri nisu pravi novac</strong><p>Služe samo za igru i nemaju novčanu vrijednost.</p></div></li>
   </ol>
   <button className="primary full" onClick={onClose}>JASNO</button>
  </section>
 </div>
}

function Footer(){return <footer className="minimal-footer"><small>Cijene su informativne i mogu se razlikovati. Virtualna zarada vrijedi samo u igri i nije stvarni novac.</small><nav className="footer-links"><Link to="/privatnost">Privatnost</Link><Link to="/uvjeti">Uvjeti</Link></nav></footer>}

function RouteFooter(){
 const path=useLocation().pathname
 if(path==='/'||path==='/igra')return null
 if(path==='/rezultat')return <footer className="results-footer"><small>Cijene su informativne i mogu se razlikovati. Virtualna zarada vrijedi samo u igri i nije stvarni novac.</small><nav className="footer-links"><Link to="/privatnost">Privatnost</Link><Link to="/uvjeti">Uvjeti</Link></nav></footer>
 return <Footer/>
}

interface TimedQuestionResolution {
 progress:TimedDailyProgress
 duplicate:boolean
}

function TimedQuestionView({state,onAnswer,onTimeout,onNext,onFinish,challengeLoading,challengeLocked,customerLabel}:{state:AppState;onAnswer:(date:string,position:number,guess:number)=>Promise<TimedQuestionResolution>;onTimeout:(date:string,position:number)=>Promise<TimedQuestionResolution>;onNext:(date:string,position:number)=>Promise<TimedDailyProgress>;onFinish:(date:string)=>Promise<void>;challengeLoading:boolean;challengeLocked:boolean;customerLabel:string}) {
 const navigate=useNavigate()
 const [raw,setRaw]=useState('')
 const [error,setError]=useState('')
 const [remaining,setRemaining]=useState(0)
 const [pending,setPending]=useState(false)
 const [rewardAmount,setRewardAmount]=useState(0)
 const [rewardSequence,setRewardSequence]=useState(0)
 const [rewardFromTotal,setRewardFromTotal]=useState(0)
 const [rewardTotal,setRewardTotal]=useState(0)
 const [rewardIntensity,setRewardIntensity]=useState<CheckoutRewardIntensity>('standard')
 const [receiptPrint,setReceiptPrint]=useState<{position:number;sequence:number}|null>(null)
 const actionLock=useRef(false)
 const timeoutLock=useRef(false)
 const retryTimeoutAt=useRef(0)
 const deadlinePerformance=useRef(0)
 const rewardTimer=useRef<number|null>(null)
 const rewardedPositions=useRef(new Set<string>())
 const printedQuestions=useRef(new Set<string>())
 const receiptPrintSequence=useRef(0)
 const previousCountdownSecond=useRef<number|null>(null)
 const checkoutRegisterZone=useRef<HTMLElement|null>(null)
 const progress=state.timedDaily
 const question=progress?.questions[progress.questions.length-1]
 const active=question?.outcome==='active'
 const isServerTimed=progress?.ruleset==='timed-v1'
 const hasProgress=Boolean(progress)
 const timedCompleted=progress?.completed??false
 const scoreSoFar=progress?.questions.reduce((sum,current)=>sum+(current.outcome==='active'?0:current.score??0),0)??0
 const seconds=Math.ceil(remaining/1000)

 const printReceipt=useCallback((date:string,questionId:string,position:number)=>{
  const key=`${date}:${questionId}`
  if(printedQuestions.current.has(key))return
  printedQuestions.current.add(key)
  playSoundEvent(`${key}:receipt`,'receipt')
  const sequence=++receiptPrintSequence.current
  setReceiptPrint({position,sequence})
 },[])

 useEffect(()=>{
  if(!question||!active)return
  const deadline=Date.parse(question.deadlineAt)
  const serverNow=question.serverNow?Date.parse(question.serverNow):null
  const networkAllowance=isServerTimed?Math.max(0,progress?.serverRoundTripMs??0)/2:0
  const remainingAtSync=serverNow===null?deadline-Date.now():deadline-serverNow-networkAllowance
  deadlinePerformance.current=performance.now()+Math.max(0,remainingAtSync)
  const tick=()=>{
   const nextRemaining=remainingTimerMs(deadlinePerformance.current,performance.now())
   setRemaining(nextRemaining)
   if(nextRemaining===0&&!timeoutLock.current&&performance.now()>=retryTimeoutAt.current){
    timeoutLock.current=true
    setPending(true)
    void onTimeout(progress.date,question.position).then(({progress:updated,duplicate})=>{
     setError('')
     if(!duplicate&&updated.questions.find(item=>item.position===question.position)?.outcome==='timed_out'){
      setRaw('')
      playSoundEvent(`${progress.date}:${question.questionId}:timeout`,'timeout')
      printReceipt(progress.date,question.questionId,question.position)
     }
    }).catch(reason=>{
     setError(cloudErrorMessage(reason,'Vrijeme je isteklo. Provjeravamo stanje sa servera prije otkrivanja odgovora.'))
     retryTimeoutAt.current=performance.now()+1000
    }).finally(()=>{
     timeoutLock.current=false
     setPending(false)
    })
   }
  }
  tick()
  const interval=window.setInterval(tick,100)
  return()=>window.clearInterval(interval)
 },[question,question?.questionId,question?.deadlineAt,question?.serverNow,question?.outcome,isServerTimed,progress?.serverRoundTripMs,progress?.date,active,onTimeout,printReceipt])

 useEffect(()=>{
  if(!active||!question||seconds<1||seconds>3){previousCountdownSecond.current=null;return}
  if(previousCountdownSecond.current===seconds)return
  previousCountdownSecond.current=seconds
  playSoundEvent(`${progress?.date}:${question.questionId}:countdown:${seconds}`,'countdown')
 },[active,progress?.date,question,seconds])

 useEffect(()=>{actionLock.current=false},[question?.position,question?.outcome,progress?.completed])
 useEffect(()=>()=>{if(rewardTimer.current!==null)window.clearTimeout(rewardTimer.current)},[])
 useEffect(()=>{
  const sequence=receiptPrint?.sequence
  if(!sequence)return
  const zone=checkoutRegisterZone.current
  const receipt=zone?.querySelector<HTMLElement>('.checkout-receipt')
  const action=zone?.querySelector<HTMLElement>('.cash-resolved-action')
  if(!receipt||!action)return
  const receiptBounds=receipt.getBoundingClientRect()
  const actionBounds=action.getBoundingClientRect()
  const top=Math.min(receiptBounds.top,actionBounds.top)
  const bottom=Math.max(receiptBounds.bottom,actionBounds.bottom)
  const margin=12
  const delta=top<margin?top-margin:bottom>window.innerHeight-margin?bottom-(window.innerHeight-margin):0
  if(delta!==0)window.scrollBy({
   top:delta,
   behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',
  })
 },[receiptPrint?.sequence])
 useEffect(()=>{
  if(challengeLocked){navigate('/');return}
  const destination=timedGameRedirectTarget(challengeLoading,hasProgress,timedCompleted||state.daily.completed)
  if(destination)navigate(destination)
 },[challengeLoading,challengeLocked,timedCompleted,state.daily.completed,hasProgress,navigate])
 if(challengeLocked)return null
 if(challengeLoading)return <main className="empty-state"><p className="eyebrow">DANAŠNJI IZAZOV</p><h1>Učitavam izazov…</h1><p>Provjeravam spremljeni vremenski pokušaj.</p></main>
 if(!progress||!question||progress.completed||state.daily.completed)return null

 const submit=async()=>{
  if(actionLock.current||!active||pending||remaining<=0)return
  const guess=parseGuess(raw)
  if(guess===null){setError('Upiši iznos do 1.000.000.000 € s najviše dvije decimale.');return}
  actionLock.current=true
  setPending(true)
  setError('')
  try{
   const {progress:updated,duplicate}=await onAnswer(progress.date,question.position,guess)
   const resolved=updated.questions.find(item=>item.position===question.position)
   if(!duplicate&&resolved?.outcome==='answered'){
    playSoundEvent(`${progress.date}:${question.questionId}:scanner`,'scanner')
    printReceipt(progress.date,question.questionId,question.position)
   }
   const updatedTotal=updated.questions.reduce((sum,item)=>sum+(item.score??0),0)
   const reward=resolved?confirmedCheckoutReward(resolved,guess,scoreSoFar,updatedTotal,duplicate):null
   const rewardKey=`${progress.date}:${question.questionId}`
   if(reward&&!rewardedPositions.current.has(rewardKey)){
    rewardedPositions.current.add(rewardKey)
    setRewardAmount(reward.amount)
    setRewardFromTotal(reward.fromTotal)
    setRewardTotal(reward.total)
    setRewardIntensity(reward.intensity)
    setRewardSequence(sequence=>sequence+1)
    playSoundEvent(`${progress.date}:${question.questionId}:reward`,'reward')
    if(reward.intensity==='exact'){
     playSoundEvent(`${progress.date}:${question.questionId}:exact`,'exact')
    }
    if(rewardTimer.current!==null)window.clearTimeout(rewardTimer.current)
    rewardTimer.current=window.setTimeout(()=>setRewardAmount(0),1150)
   }
  }catch(reason){
   setError(cloudErrorMessage(reason,'Odgovor nije potvrđen. Provjeri vezu i pokušaj ponovno.'))
   actionLock.current=false
  }finally{setPending(false)}
 }

 const advance=async()=>{
  if(actionLock.current||!question||question.outcome==='active')return
  actionLock.current=true
  setPending(true)
  setError('')
  if(question.position<5){
   window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})
  }
  try{
   if(question.position===5)await onFinish(progress.date)
   else{
    await onNext(progress.date,question.position+1)
    setRaw('')
   }
  }catch(reason){
   setError(cloudErrorMessage(reason,'Sljedeće pitanje trenutačno nije dostupno. Pokušaj ponovno.'))
   actionLock.current=false
  }finally{setPending(false)}
 }

 const timerTone=seconds>10?'safe':seconds>5?'warning':'urgent'
 const completedCount=progress.questions.filter(item=>item.outcome!=='active').length
 const registerValue=cashRegisterDisplayValue(question,raw)
 return <main className="checkout-scene">
  <div className="checkout-layout">
   <CustomerDisplay question={question} seconds={seconds} remaining={remaining} timerTone={timerTone}/>
   <ShoppingBasketSummary position={question.position} completedCount={completedCount}/>
   <section className="checkout-workstation" aria-label="Radno mjesto blagajne">
    <ReceiptPrinter
     outcome={question.outcome}
     error={!active?error:''}
     receipt={!active?<CheckoutReceipt
      question={question}
      date={progress.date}
       customerLabel={customerLabel}
      animate={receiptPrint?.position===question.position}
      printSequence={receiptPrint?.position===question.position?receiptPrint.sequence:0}
     />:undefined}
     nextAction={!active?{
      label:question.position===5?'Završi dnevni izazov':'Sljedeći artikl',
      onClick:()=>void advance(),
     }:undefined}
     pending={pending}
    />
    <section className="checkout-register-zone" aria-label="Blagajna CIFRA" data-question-outcome={question.outcome} ref={checkoutRegisterZone}>
     <CashRegister
      value={registerValue}
      disabled={pending||!active||remaining<=0}
      pending={pending}
      error={active?error:''}
      statusMessage={active&&remaining===0?(pending?'Provjeravamo istek vremena…':'Veza je potrebna za potvrdu isteka vremena.'):''}
      resolvedOutcome={question.outcome==='active'?undefined:question.outcome}
      resolvedAction={!active?{
       label:question.position===5?'Završi dnevni izazov':'Sljedeći artikl',
       onClick:()=>void advance(),
      }:undefined}
      onChange={value=>{setRaw(value);setError('')}}
      onSubmit={submit}
     />
     {!active&&error&&<p className="error checkout-next-error" role="alert">{error}</p>}
    </section>
    <VirtualWallet
     total={scoreSoFar}
     rewardAmount={rewardAmount}
     rewardSequence={rewardSequence}
     rewardFromTotal={rewardFromTotal}
     rewardTotal={rewardTotal}
     rewardIntensity={rewardIntensity}
     pending={pending}
    />
   </section>
  </div>
  <p className="checkout-wallet-disclaimer">Virtualna zarada vrijedi samo u igri i nije stvarni novac.</p>
 </main>
}

export function TimedResults({state,syncStatus,syncMessage,onRetrySync,customerLabel,isGuest,onAccount,animateCompletion,onCompletionAnimationEnd,resultConfirmed,resultLoading,resultMessage}:{state:AppState;syncStatus:'idle'|'saving'|'synced'|'error';syncMessage:string;onRetrySync:()=>void;customerLabel:string;isGuest:boolean;onAccount:()=>void;animateCompletion:boolean;onCompletionAnimationEnd:()=>void;resultConfirmed:boolean;resultLoading:boolean;resultMessage:string}){
 const [toast,setToast]=useState('')
 const progress=state.timedDaily
 const rows=progress?.questions.slice().sort((first,second)=>first.position-second.position)??[]
 const summary=summarizeTimedResult(rows)
 const total=summary.totalEarnings
 const titleProgress=dailyTitleProgress(total)
 const boxes=rows.map(question=>question.outcome==='timed_out'?'⬛':(question.score??0)>=850?'🟩':(question.score??0)>=650?'🟨':(question.score??0)>=350?'🟧':'⬜').join('')
 const share=async()=>{
  const text=`CIFRA #${challengeNumber(progress?.date??state.daily.date).toString().padStart(3,'0')}\n🏆 Zarada: ${formatPrice(total)} / ${formatPrice(5000)} virtualnih eura\n🏅 Današnja titula: ${titleProgress?.earned.name??'—'}\n${boxes}\nIgrao sam CIFRA izazov!\n🔥 ${formatCroatianDayCount(state.currentStreak)} u nizu\n\ncifra.hr`
  try{
   if(navigator.share)await navigator.share({title:'CIFRA rezultat',text})
   else{await navigator.clipboard.writeText(text);setToast('Rezultat kopiran!');setTimeout(()=>setToast(''),2600)}
  }catch{
   try{await navigator.clipboard.writeText(text);setToast('Rezultat kopiran!');setTimeout(()=>setToast(''),2600)}
   catch{const area=document.createElement('textarea');area.value=text;document.body.appendChild(area);area.select();document.execCommand('copy');area.remove();setToast('Rezultat kopiran!');setTimeout(()=>setToast(''),2600)}
  }
 }
 if(!resultConfirmed||!state.daily.completed||!progress?.completed)return <main className="empty-state result-unconfirmed"><BarChart3/><h1>{resultLoading?'Provjeravamo današnji rezultat':'Rezultat još nije potvrđen'}</h1><p role={resultLoading?'status':'alert'}>{resultMessage||'Dovrši današnji izazov i provjeri vezu sa CIFRA poslužiteljem.'}</p><Link className="primary" to="/">Natrag u trgovinu</Link></main>
 return <main className="final-results-scene">
  <header className="final-completion-heading">
   <h1>Kupovina završena!</h1>
   <p>Svih pet artikala obrađeno — u nastavku je tvoj završni račun.</p>
  </header>
  <div className="final-results-layout">
   <div className="final-reward-summary">
    <div className={`final-results-wallet${animateCompletion?' final-wallet-celebrating':''}`}>
     <VirtualWallet
      total={total}
      rewardAmount={0}
      rewardSequence={0}
      rewardFromTotal={total}
      rewardTotal={total}
      rewardIntensity="standard"
      pending={false}
     />
     {animateCompletion&&<span className="final-celebration-coins" aria-hidden="true"><i/><i/><i/></span>}
    </div>
    <p className="final-max-earnings">Maksimalno moguće: {formatPrice(5000)}</p>
    {titleProgress&&progress&&<ResultClipboard
      progress={progress}
      titleProgress={titleProgress}
      currentStreak={state.currentStreak}
      bestStreak={state.bestStreak}
      animateCelebration={animateCompletion&&titleProgress.earned.id==='cifra-king'}
    />}
    <div className={`final-results-actions${isGuest?' is-guest':''}`}>
     <button className="share-button final-share-button" onClick={()=>void share()}><Share2 size={18}/> Podijeli rezultat</button>
     {isGuest&&<button className="primary final-save-account" onClick={onAccount}>Spremi napredak registracijom</button>}
     <Link className="primary final-home-button" to="/">Napusti trgovinu</Link>
    </div>
    <div className="final-results-status">
     {toast&&<div className="toast" role="status">{toast}</div>}
     {syncStatus==='saving'&&<p className="sync-status" role="status">Spremam rezultat na CIFRA poslužitelj…</p>}
     {syncStatus==='synced'&&<p className="sync-status" role="status">Rezultat i niz spremljeni su na CIFRA poslužitelju.</p>}
     {syncStatus==='error'&&<div className="sync-error" role="alert"><p>{syncMessage}</p><button className="text-button" onClick={onRetrySync}>Pokušaj ponovno</button></div>}
    </div>
   </div>
   <FinalCheckoutReceipt
    progress={progress}
    customerLabel={customerLabel}
    animate={animateCompletion}
    onAnimationEnd={onCompletionAnimationEnd}
   />
  </div>
 </main>
}

function PrivacyPage(){return <main className="legal-page"><p className="eyebrow">Pravila</p><h1>Privatnost</h1><p>Registracija u CIFRA-i nije obavezna. Gosti koriste anonimni Supabase račun; odgovori, vremenski napredak i rezultat izazova obrađuju se na poslužitelju. Preglednik čuva sesiju i sigurnosni ključ koji pomaže povezati pokušaj pri prijavi ili promjeni računa.</p><p>Ako izradite račun, Supabase obrađuje email adresu, profil, odgovore i rezultate radi prijave i sinkronizacije među uređajima. Rezultati računa mogu se čitati samo uz prijavu na pripadajući račun. Brisanje podataka preglednika ne briše već spremljene podatke na poslužitelju.</p></main>}
function TermsPage(){return <main className="legal-page"><p className="eyebrow">Pravila</p><h1>Uvjeti korištenja</h1><p>Pitanja i cijene dolaze iz dnevnog izazova pohranjenog na CIFRA poslužitelju. Demo izazov koristi ilustrativne cijene; provjereni izazov ovisi o izvorima i pravilima svježine podataka.</p><p>Rezultati računaju se na poslužitelju, ali to ne dokazuje da je igrač odgovarao bez pomoći ili automatizacije. Rezultati trenutačno nisu natjecateljski rang.</p></main>}

function AppShell({children,entranceActive}:{children:ReactNode;entranceActive:boolean}){
 const path=useLocation().pathname
 const isHome=path==='/'
 const isGame=path==='/igra'
 return <div className={`app-shell${isHome?' app-shell-home':''}${isGame?' app-shell-game':''}${!isHome&&!isGame?' app-shell-internal':''}`}>
  {entranceActive&&<div className="store-entrance-transition" aria-hidden="true">
   <div className="store-transition-artwork">
    <picture className="store-transition-closed">
     <source media="(max-width: 900px)" srcSet="/scenes/optimized/store-mobile-closed.jpg"/>
     <img src="/scenes/optimized/store-desktop-closed.jpg" alt="" />
    </picture>
   </div>
  </div>}
  {children}
 </div>
}

export default function App(){
  const [state,setState]=useState<AppState>(()=>loadState())
  const [soundEnabled,setSoundEnabledState]=useState(readSoundPreference)
  const [storeEntranceActive,setStoreEntranceActive]=useState(false)
  const [user,setUser]=useState<User|null>(null)
  const userRef=useRef(user)
  const attemptToken=useRef('')
  const [authOpen,setAuthOpen]=useState(false)
  const [authInitialMode,setAuthInitialMode]=useState<'login'|'register'>('login')
  const [passwordRecovery,setPasswordRecovery]=useState(false)
  const [how,setHow]=useState(false)
  const [loyaltyOpen,setLoyaltyOpen]=useState(false)
  const [cloudGameMode,setCloudGameMode]=useState<CloudGameplayMode|null>(null)
  const [storefrontLockState,setStorefrontLockState]=useState<StorefrontLockState>(null)
  const [cloudSnapshot,setCloudSnapshot]=useState<CloudSnapshot|null>(null)
  const [guestModeLoading,setGuestModeLoading]=useState(Boolean(supabase))
  const [cloudStatus,setCloudStatus]=useState<'loading'|'ready'|'error'|'locked'>(supabase?'loading':'error')
  const [connectionEpoch,setConnectionEpoch]=useState(0)
  const [cloudMessage,setCloudMessage]=useState(supabase?'':'Za sigurnu igru potrebna je veza sa CIFRA poslužiteljem. Lokalni demo način rada nije dostupan.')
  const [rolloverMessage,setRolloverMessage]=useState('')
  const [attemptStarting,setAttemptStarting]=useState(false)
  const [syncStatus,setSyncStatus]=useState<'idle'|'saving'|'synced'|'error'>('idle')
  const [syncMessage,setSyncMessage]=useState('')
  const [completionAnimationPending,setCompletionAnimationPending]=useState(false)
  const stateRef=useRef(state)
  const activeStorageKey=useRef<string>(guestStorageKey)
  const skipStorageWrite=useRef(false)
  const attemptTokenKey=useRef('')
  const browserClaim=useRef('')
  const dayTransition=useRef(false)
  const storeEntranceTimer=useRef<number|null>(null)

  const toggleSound=()=>{
    const enabled=!soundEnabled
    setSoundPreference(enabled)
    setSoundEnabledState(enabled)
    if(enabled)unlockAudio()
  }

  const enterStore=()=>{
    playSound('doorbell')
    setStoreEntranceActive(true)
    if(storeEntranceTimer.current!==null)window.clearTimeout(storeEntranceTimer.current)
    storeEntranceTimer.current=window.setTimeout(()=>{
      storeEntranceTimer.current=null
      setStoreEntranceActive(false)
    },650)
  }

  useEffect(()=>()=>{if(storeEntranceTimer.current!==null)window.clearTimeout(storeEntranceTimer.current)},[])

  useEffect(()=>{userRef.current=user},[user])
  useEffect(()=>{stateRef.current=state},[state])
  useEffect(()=>{
    const activeUser=userRef.current
    const key=activeUser?`${activeUser.id}:${croatiaDateKey()}`:''
    attemptTokenKey.current=key
    attemptToken.current=activeUser?readAttemptToken(activeUser.id,croatiaDateKey()):''
  },[user?.id])
  useEffect(()=>{
    const activeUser=userRef.current
    const storageKey=activeUser?userStorageKey(activeUser.id):guestStorageKey
    if(storageKey===activeStorageKey.current)return
    activeStorageKey.current=storageKey
    skipStorageWrite.current=true
    queueMicrotask(()=>{
      if(activeStorageKey.current===storageKey)setState(loadState(storageKey))
    })
  },[user?.id])

  useEffect(()=>{
    if(skipStorageWrite.current){skipStorageWrite.current=false;return}
    if(!saveState(state,activeStorageKey.current)){
      queueMicrotask(()=>setCloudMessage('Preglednik nije mogao spremiti lokalnu kopiju napretka. Poslužiteljski napredak nije izgubljen.'))
    }
  },[state])

  useEffect(()=>{
    const refresh=()=>{if(userRef.current)setConnectionEpoch(epoch=>epoch+1)}
    window.addEventListener('online',refresh)
    window.addEventListener('focus',refresh)
    return()=>{window.removeEventListener('online',refresh);window.removeEventListener('focus',refresh)}
  },[])

  useEffect(()=>{
    const onStorage=(event:StorageEvent)=>{
      if(event.key===SOUND_PREFERENCE_KEY){
        const enabled=readSoundPreference()
        setSoundPreference(enabled)
        setSoundEnabledState(enabled)
      }
      if(event.key==='cifra-browser-claim-v2'&&event.newValue){
        const credential=parseBrowserClaimCredential(event.newValue)
        if(credential)browserClaim.current=credential.token
      }
      if(event.key!==activeStorageKey.current||!event.newValue)return
      const incoming=loadState(activeStorageKey.current)
      setState(current=>{
        const currentUpdate=Math.max(current.daily.updatedAt,current.timedDaily?.updatedAt??0)
        const incomingUpdate=Math.max(incoming.daily.updatedAt,incoming.timedDaily?.updatedAt??0)
        return incoming.daily.date===current.daily.date&&incomingUpdate>currentUpdate?incoming:current
      })
    }
    window.addEventListener('storage',onStorage)
    return()=>window.removeEventListener('storage',onStorage)
  },[])

  useEffect(()=>{
    const client=supabase
    if(!client)return
    let active=true
    const {data:{subscription}}=client.auth.onAuthStateChange((event,session)=>{
      if(!active)return
      const sessionUser=session?.user??null
      setUser(current=>current?.id===sessionUser?.id
        &&current?.is_anonymous===sessionUser?.is_anonymous?current:sessionUser)
      if(event==='PASSWORD_RECOVERY'){setPasswordRecovery(true);setAuthOpen(true)}
      if(event==='SIGNED_OUT'){attemptToken.current='';attemptTokenKey.current='';setCloudGameMode(null);setCloudSnapshot(null);setGuestModeLoading(true);setCloudStatus('loading');setSyncStatus('idle')}
    })
    void client.auth.getSession().then(async({data,error})=>{
      if(error)throw error
      if(!active)return
      if(data.session?.user){
        setUser(current=>current?.id===data.session?.user.id?current:data.session?.user??null)
        return
      }
      const {data:anonymousData,error:anonymousError}=await client.auth.signInAnonymously()
      if(anonymousError)throw anonymousError
      if(active)setUser(anonymousData.user)
    }).catch(error=>{
      if(active){setGuestModeLoading(false);setCloudStatus('error');setCloudMessage(cloudErrorMessage(error,'Prijava se trenutačno ne može provjeriti.'))}
    })
    return()=>{active=false;subscription.unsubscribe()}
  },[])

  useEffect(()=>{
    if(!supabase||!user?.id||!user.is_anonymous)return
    let active=true
    void getOrCreateBrowserClaim().then(token=>{
      if(!active||userRef.current?.id!==user.id)return
      browserClaim.current=token
      const today=croatiaDateKey()
      return prepareBrowserAttempt(today,token).then(()=>Promise.all([fetchTodayGameplayMode(today),fetchCloudSnapshot(user)]))
    }).then(async responses=>{
      if(!active||!responses||userRef.current?.id!==user.id)return
      const [mode,snapshot]=responses
      if(!mode.timed_enabled||mode.attempt_ruleset==='untimed-v1')throw new Error('timed_gameplay_required')
      setCloudGameMode(mode)
      setCloudSnapshot(snapshot)
      if(mode.has_result){
        const progressStart=performance.now()
        const rows=await fetchTimedAttemptProgress(mode.challenge_date,browserClaim.current)
        const progress=timedDailyFromCloud(mode.challenge_date,mode.challenge_id,mode.is_demo,rows,true,performance.now()-progressStart)
        setSyncStatus('synced')
        setState(previous=>{
          const current=previous.daily.date===mode.challenge_date?previous.daily:rolloverDaily(previous,mode.challenge_date).daily
          return {...previous,daily:projectTimedProgressToDaily(current,progress),timedDaily:progress}
        })
      }else if(mode.attempt_ruleset==='timed-v1'){
        const started=await startTimedDailyAttempt(mode.challenge_date,browserClaim.current)
        attemptToken.current=started.attempt_token
        attemptTokenKey.current=`${user.id}:${mode.challenge_date}`
        storeAttemptToken(user.id,mode.challenge_date,started.attempt_token)
        const progressStart=performance.now()
        const rows=await fetchTimedAttemptProgress(mode.challenge_date,browserClaim.current)
        const progress=timedDailyFromCloud(mode.challenge_date,mode.challenge_id,mode.is_demo,rows,false,performance.now()-progressStart)
        setState(previous=>{
          const current=previous.daily.date===mode.challenge_date?previous.daily:rolloverDaily(previous,mode.challenge_date).daily
          return {...previous,daily:projectTimedProgressToDaily(current,progress),timedDaily:progress}
        })
      }else{
        setState(previous=>{
          return {...previous,daily:newDaily(mode.challenge_date,undefined,mode.challenge_id),timedDaily:null}
        })
      }
      setCloudStatus('ready')
      setStorefrontLockState(null)
      setCloudMessage('')
    }).catch(error=>{
      if(!active||userRef.current?.id!==user.id)return
      if(isDailyAttemptOwnedByAnotherAccount(error)){
        setCloudStatus('locked')
        setStorefrontLockState('unknown-other')
        void fetchStorefrontLockState(croatiaDateKey(),browserClaim.current).then(setStorefrontLockState)
        setCloudMessage('Današnji pokušaj u ovom pregledniku povezan je s drugim računom. Prijavi se na taj račun za pregled rezultata ili nastavak izazova.')
        return
      }
      setGuestModeLoading(false)
      setCloudStatus('error')
      setCloudMessage(cloudErrorMessage(error,'Supabase veza nije dostupna. Provjeri vezu i pokušaj ponovno.'))
    }).finally(()=>{if(active)setGuestModeLoading(false)})
    return()=>{active=false}
  },[user,user?.id,user?.is_anonymous,connectionEpoch])

  useEffect(()=>{
    const activeUser=userRef.current
    if(!activeUser||activeUser.is_anonymous||!supabase)return
    let active=true
    const userId=activeUser.id
    const today=croatiaDateKey()
    queueMicrotask(()=>{
      if(!active)return
      setCloudStatus(previous=>previous==='ready'?previous:'loading')
      setCloudMessage('')
      setSyncStatus('idle')
    })
    void (async()=>{
      const claimToken=await getOrCreateBrowserClaim()
      browserClaim.current=claimToken
      await prepareBrowserAttempt(today,claimToken)
      const [mode,snapshot]=await Promise.all([fetchTodayGameplayMode(today),fetchCloudSnapshot(activeUser)])
      if(!active||userRef.current?.id!==userId||croatiaDateKey()!==today)return
      setCloudGameMode(mode)
      setCloudSnapshot(snapshot)
      if(snapshot.todayResult?.challengeId===mode.challenge_id)setSyncStatus('synced')
      const useTimed=mode.attempt_ruleset==='timed-v1'||(mode.timed_enabled&&mode.attempt_ruleset===null)
      if(!useTimed)throw new Error('timed_gameplay_required')
      if(mode.attempt_ruleset!=='timed-v1'){
        setCloudStatus('ready')
        setStorefrontLockState(null)
        setState(previous=>({...previous,daily:newDaily(today,undefined,mode.challenge_id),timedDaily:null}))
        return
      }
      if(snapshot.todayResult?.challengeId!==mode.challenge_id){
        const started=await startTimedDailyAttempt(today,claimToken)
        if(!active||userRef.current?.id!==userId||croatiaDateKey()!==today)return
        attemptToken.current=started.attempt_token
        attemptTokenKey.current=`${userId}:${today}`
        storeAttemptToken(userId,today,started.attempt_token)
      }
      const progressStart=performance.now()
      const rows=await fetchTimedAttemptProgress(today,claimToken)
      const roundTrip=performance.now()-progressStart
      if(!active||userRef.current?.id!==userId||croatiaDateKey()!==today)return
      const timed=timedDailyFromCloud(today,mode.challenge_id,mode.is_demo,rows,snapshot.todayResult?.challengeId===mode.challenge_id,roundTrip)
      setCloudStatus('ready')
      setStorefrontLockState(null)
      setState(previous=>{
        const currentDaily=previous.daily.date===today?previous.daily:rolloverDaily(previous,today).daily
        return {...previous,daily:projectTimedProgressToDaily(currentDaily,timed),timedDaily:timed}
      })
    })().catch(error=>{
      if(!active||userRef.current?.id!==userId||croatiaDateKey()!==today)return
      if(isDailyAttemptOwnedByAnotherAccount(error)){
        setCloudStatus('locked')
        setStorefrontLockState('unknown-other')
        void fetchStorefrontLockState(croatiaDateKey(),browserClaim.current).then(setStorefrontLockState)
        setCloudMessage(cloudErrorMessage(error,'Današnji pokušaj u ovom pregledniku povezan je s drugim računom. Prijavi se na taj račun za pregled rezultata ili nastavak izazova.'))
        return
      }
      setCloudStatus('error')
      setCloudMessage(cloudErrorMessage(error,'Supabase veza nije dostupna. Provjeri vezu i pokušaj ponovno.'))
    }).finally(()=>{if(active)setGuestModeLoading(false)})
    return()=>{active=false}
  },[user?.id,user?.is_anonymous,connectionEpoch])

  const getTimedAttemptToken=useCallback(async(date:string,forceRefresh=false)=>{
    if(!user)throw new Error('Prijava je potrebna za sinkronizaciju vremenskog pokušaja.')
    const key=`${user.id}:${date}`
    let token=attemptTokenKey.current===key?attemptToken.current:readAttemptToken(user.id,date)
    if(!token||forceRefresh){
      const attempt=await startTimedDailyAttempt(date,browserClaim.current)
      token=attempt.attempt_token
      attemptToken.current=token
      attemptTokenKey.current=key
      if(!storeAttemptToken(user.id,date,token)){
        setCloudMessage('Preglednik ne može spremiti token pokušaja; ostani u ovoj kartici do slanja rezultata.')
      }
    }else if(attemptTokenKey.current!==key){
      attemptToken.current=token
      attemptTokenKey.current=key
    }
    return token
  },[user])

  const withTimedAttemptToken=useCallback(async <T,>(date:string,operation:(token:string)=>Promise<T>):Promise<T>=>{
    let token=await getTimedAttemptToken(date)
    try{return await operation(token)}
    catch(error){
      if(!getErrorMessage(error).includes('challenge_attempt_token_expired_or_invalid'))throw error
      token=await getTimedAttemptToken(date,true)
      return operation(token)
    }
  },[getTimedAttemptToken])

  const applyTimedProgress=useCallback((progress:TimedDailyProgress)=>{
    setState(previous=>{
      const rolled=previous.daily.date===progress.date?previous:rolloverDaily(previous,progress.date)
      return {...rolled,daily:projectTimedProgressToDaily(rolled.daily,progress),timedDaily:progress}
    })
  },[])

  const timedSyncEpoch=useRef(0)
  const refreshTimedProgress=useCallback(async(date:string,completed=false)=>{
    const activeUser=userRef.current
    if(!activeUser||activeUser.id!==user?.id)throw new Error('Prijava se promijenila; osvježi pokušaj prije nastavka.')
    const mode=cloudGameMode?.challenge_date===date?cloudGameMode:await fetchTodayGameplayMode(date)
    const requestEpoch=++timedSyncEpoch.current
    const requestStarted=performance.now()
    const rows=await fetchTimedAttemptProgress(date,browserClaim.current)
    const progress=timedDailyFromCloud(date,mode.challenge_id,mode.is_demo,rows,completed,performance.now()-requestStarted)
    if(userRef.current?.id!==activeUser.id||croatiaDateKey()!==date)throw new Error('Dnevni izazov se promijenio; osvježi stranicu za trenutačno stanje.')
    if(requestEpoch!==timedSyncEpoch.current)return stateRef.current.timedDaily??progress
    applyTimedProgress(progress)
    return progress
  },[user,cloudGameMode,applyTimedProgress])

  const handleTimedAnswer=useCallback(async(date:string,position:number,guess:number):Promise<TimedQuestionResolution>=>{
    if(!userRef.current||cloudStatus!=='ready')throw new Error('Potrebna je veza sa CIFRA poslužiteljem za potvrdu odgovora.')
    const response=await withTimedAttemptToken(date,token=>submitTimedAnswer(date,position,guess,token,browserClaim.current))
    const progress=await refreshTimedProgress(date)
    return {progress,duplicate:response.duplicate}
  },[cloudStatus,withTimedAttemptToken,refreshTimedProgress])

  const handleTimedTimeout=useCallback(async(date:string,position:number):Promise<TimedQuestionResolution>=>{
    if(!userRef.current||cloudStatus!=='ready')throw new Error('Potrebna je veza sa CIFRA poslužiteljem za potvrdu isteka vremena.')
    const response=await withTimedAttemptToken(date,token=>expireTimedQuestion(date,position,token,browserClaim.current))
    const progress=await refreshTimedProgress(date)
    return {progress,duplicate:response.duplicate}
  },[cloudStatus,withTimedAttemptToken,refreshTimedProgress])

  const handleTimedNext=useCallback(async(date:string,position:number):Promise<TimedDailyProgress>=>{
    if(!userRef.current||cloudStatus!=='ready')throw new Error('Potrebna je veza sa CIFRA poslužiteljem za pokretanje sljedećeg pitanja.')
    await withTimedAttemptToken(date,token=>startTimedQuestion(date,position,token,browserClaim.current))
    return refreshTimedProgress(date)
  },[cloudStatus,withTimedAttemptToken,refreshTimedProgress])

  const finishTimedResult=useCallback(async(date:string,progressOverride?:TimedDailyProgress)=>{
    const current=progressOverride??stateRef.current.timedDaily
    if(!current||current.date!==date||current.questions.length!==5||current.questions.some(question=>question.outcome==='active')){
      throw new Error('Za završetak izazova potrebno je riješiti svih pet pitanja.')
    }
    if(!userRef.current)throw new Error('Prijava gosta nije dostupna. Pokušaj ponovno uspostaviti vezu sa serverom.')
    if(cloudStatus!=='ready')throw new Error('Potrebna je veza sa CIFRA poslužiteljem za spremanje rezultata.')
    setSyncStatus('saving')
    setSyncMessage('')
    try{
      const result=await withTimedAttemptToken(date,token=>submitTimedResult(date,token,browserClaim.current))
      if(!result.duplicate){
        playSoundEvent(`${date}:challenge-completion`,'completion')
        if(result.total_score===5000)playSoundEvent(`${date}:perfect-result`,'perfect')
      }
      const activeUser=userRef.current
      if(!activeUser)throw new Error('Prijava se promijenila prije spremanja rezultata.')
      const snapshot=await fetchCloudSnapshot(activeUser)
      if(userRef.current?.id!==activeUser.id||snapshot.userId!==activeUser.id)throw new Error('Račun se promijenio prije osvježavanja statistike.')
      const completed={...current,completed:true,updatedAt:Date.now()}
      setCloudSnapshot(snapshot)
      setCompletionAnimationPending(true)
      setState(previous=>{
        const rolled=previous.daily.date===date?previous:rolloverDaily(previous,date)
        const daily={...projectTimedProgressToDaily(rolled.daily,completed),completed:true,index:4,revealed:false}
        return mergeCloudSnapshot({...rolled,daily,timedDaily:completed},snapshot)
      })
      setSyncStatus('synced')
    }catch(error){
      setSyncStatus('error')
      setSyncMessage(cloudErrorMessage(error,'Rezultat nije potvrđen. Napredak ostaje spremljen; pokušaj ponovno.'))
      throw error
    }
  },[cloudStatus,withTimedAttemptToken])

  useEffect(()=>{
    let timer=0
    let active=true
    const advanceDay=async()=>{
      const activeUser=userRef.current
      const today=croatiaDateKey()
      const current=stateRef.current
      if(current.daily.date===today||dayTransition.current)return
      dayTransition.current=true
      setState(previous=>rolloverDaily(previous,today))
      setRolloverMessage('Započeo je novi dnevni izazov. Nedovršeni pokušaj ostao je spremljen na ovom uređaju.')
      if(!activeUser||!supabase){dayTransition.current=false;return}
      setCloudStatus('loading')
      setConnectionEpoch(epoch=>epoch+1)
      dayTransition.current=false
    }
    const schedule=()=>{
      if(!active)return
      timer=window.setTimeout(()=>{
        void advanceDay().finally(schedule)
      },Math.max(1000,millisecondsUntilNextCroatiaDay()+250))
    }
    const recheck=()=>{
      if(document.visibilityState==='visible'&&stateRef.current.daily.date!==croatiaDateKey())void advanceDay()
    }
    schedule()
    document.addEventListener('visibilitychange',recheck)
    window.addEventListener('focus',recheck)
    window.addEventListener('pageshow',recheck)
    return()=>{
      active=false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange',recheck)
      window.removeEventListener('focus',recheck)
      window.removeEventListener('pageshow',recheck)
    }
  },[user?.id])

  const activeCloudSnapshot=user&&cloudSnapshot?.userId===user.id?cloudSnapshot:null
  const displayState=user&&activeCloudSnapshot?mergeCloudSnapshot(state,activeCloudSnapshot):state
  const signedIn=Boolean(user&&!user.is_anonymous)
  const hasServerAccountData=Boolean(signedIn&&activeCloudSnapshot)
  const todayTitle=activeCloudSnapshot?.todayResult
    && cloudGameMode
    && activeCloudSnapshot.todayResult.challengeId===cloudGameMode.challenge_id
    ? dailyTitleProgress(activeCloudSnapshot.todayResult.scores.reduce((total,score)=>total+score,0))?.earned??null
    : null
  const highestTitle=signedIn
    ? activeCloudSnapshot?highestEarnedTitle(activeCloudSnapshot.totalGames,activeCloudSnapshot.bestScore):null
    : highestEarnedTitle(displayState.totalGames,displayState.bestScore)
  const displayName=publicPlayerName(user,activeCloudSnapshot?.profile??null)
  const start=async()=>{
    if(guestModeLoading||attemptStarting)return false
    if(cloudStatus==='locked')return false
    if(!supabase){
      setCloudMessage('Za sigurnu igru potrebna je veza sa CIFRA poslužiteljem. Pokušaj ponovno kada veza bude dostupna.')
      return false
    }
    if(!user){
      setGuestModeLoading(true)
      try{
        const {data,error}=await supabase.auth.signInAnonymously()
        if(error)throw error
        setUser(data.user)
      }catch(error){
        setCloudStatus('error')
        setCloudMessage(cloudErrorMessage(error,'Gostujuću prijavu nije moguće pokrenuti. Provjeri vezu i pokušaj ponovno.'))
      }finally{setGuestModeLoading(false)}
      return false
    }
    const today=croatiaDateKey()
    const activeState=state.daily.date===today?state:rolloverDaily(state,today)
    if(activeState!==state)setRolloverMessage('Započeo je novi dnevni izazov. Nedovršeni pokušaj ostao je spremljen na ovom uređaju.')
    if(cloudStatus==='error')return false
    if(cloudStatus!=='ready'||!cloudGameMode){
      setCloudMessage('Nije moguće otvoriti vremenski pokušaj bez provjere veze sa CIFRA računom. Pokušaj ponovno kada veza bude dostupna.')
      return false
    }
    setAttemptStarting(true)
    try{
        const started=await startTimedDailyAttempt(today,browserClaim.current)
        if(userRef.current?.id!==user.id||croatiaDateKey()!==today)return false
        attemptToken.current=started.attempt_token
        attemptTokenKey.current=`${user.id}:${today}`
        storeAttemptToken(user.id,today,started.attempt_token)
        setCloudGameMode({...cloudGameMode,attempt_ruleset:'timed-v1'})
        const progressStart=performance.now()
        const rows=await fetchTimedAttemptProgress(today,browserClaim.current)
        const timed=timedDailyFromCloud(today,cloudGameMode.challenge_id,cloudGameMode.is_demo,rows,activeCloudSnapshot?.todayResult?.challengeId===cloudGameMode.challenge_id,performance.now()-progressStart)
        if(userRef.current?.id!==user.id||croatiaDateKey()!==today)return false
        applyTimedProgress(timed)
        const allResolved=timed.questions.length===5&&timed.questions.every(question=>question.outcome!=='active')
        if(allResolved&&!timed.completed){await finishTimedResult(today,timed);return 'result'}
        return timed.completed?'result':'game'
      }catch(error){
        if(getErrorMessage(error).includes('challenge_attempt_already_submitted')
          ||getErrorMessage(error).includes('daily_challenge_already_completed')){
          const snapshot=await fetchCloudSnapshot(user)
          if(userRef.current?.id!==user.id||snapshot.userId!==user.id)return false
          if(snapshot.todayResult?.challengeId===cloudGameMode.challenge_id){
            const rows=await fetchTimedAttemptProgress(today,browserClaim.current)
            const completed=timedDailyFromCloud(today,cloudGameMode.challenge_id,cloudGameMode.is_demo,rows,true,0)
            setCloudSnapshot(snapshot)
            setState(previous=>{
              const rolled=previous.daily.date===today?previous:rolloverDaily(previous,today)
              return mergeCloudSnapshot({...rolled,daily:projectTimedProgressToDaily(rolled.daily,completed),timedDaily:completed},snapshot)
            })
            setSyncStatus('synced')
            setCloudStatus('ready')
            return 'result'
          }
        }
        setCloudMessage(cloudErrorMessage(error,'Vremenski pokušaj nije dostupan. Provjeri vezu i pokušaj ponovno.'))
        return false
    }finally{setAttemptStarting(false)}
  }
  const signOut=async()=>{
    if(!supabase)throw new Error('Supabase nije konfiguriran.')
    await authorizeBrowserClaimHandoff()
    const {error}=await supabase.auth.signOut()
    if(error)throw error
    const {data,error:anonymousError}=await supabase.auth.signInAnonymously()
    if(anonymousError){
      setGuestModeLoading(false)
      setCloudStatus('error')
      setCloudMessage(cloudErrorMessage(anonymousError,'Gostujuću prijavu nije moguće pokrenuti.'))
      throw anonymousError
    }
    setUser(data.user)
  }
  const openAccount=()=>{setAuthInitialMode('login');setAuthOpen(true)}
  const openRegistration=()=>{setAuthInitialMode('register');setAuthOpen(true)}
  const openLoyaltyCard=()=>setLoyaltyOpen(true)
  const saveUsername=async(username:string)=>{
    const activeUser=userRef.current
    if(!activeUser||activeUser.is_anonymous)throw new Error('Prijavi se na račun za spremanje korisničkog imena.')
    await updatePublicUsername(activeUser,username)
    const snapshot=await fetchCloudSnapshot(activeUser)
    if(userRef.current?.id!==activeUser.id)throw new Error('Račun se promijenio prije osvježavanja profila.')
    setCloudSnapshot(snapshot)
  }
  const statsLoading=Boolean(guestModeLoading||(signedIn&&!activeCloudSnapshot))
  const statsError=signedIn&&!activeCloudSnapshot&&cloudStatus!=='loading'
    ? cloudMessage||(cloudStatus==='locked'
      ? 'Statistika računa trenutačno nije dostupna zbog zaključanog izazova.'
      : 'Statistiku nije moguće učitati s CIFRA poslužitelja.')
    : ''
  const statisticsState=statsLoading
    ? {...displayState,currentStreak:0,bestStreak:0,totalGames:0,totalPoints:0,bestScore:0,exactGuesses:0,history:[]}
    : displayState
  const resultProgress=displayState.timedDaily
  const resultConfirmed=Boolean(cloudStatus==='ready'
    && resultProgress?.date===displayState.daily.date
    && resultProgress.completed
    && resultProgress.questions.length===5
    && resultProgress.questions.every(question=>question.outcome!=='active'))

  return <BrowserRouter><AppShell entranceActive={storeEntranceActive}>
    <SceneNavigation state={displayState} signedIn={signedIn} hasServerAccountData={hasServerAccountData} displayName={displayName} highestTitle={highestTitle} howOpen={how} soundEnabled={soundEnabled} onSoundToggle={toggleSound} onHow={()=>setHow(true)} onAccount={openAccount} onLoyalty={openLoyaltyCard}/>
    <Routes>
      <Route path="/" element={<StorefrontHome state={displayState} onStart={start} serverDemo={cloudGameMode?.is_demo} challengeLoading={Boolean(attemptStarting||guestModeLoading||cloudStatus==='loading')} challengeLocked={cloudStatus==='locked'} canStart={Boolean(user&&cloudGameMode&&cloudStatus==='ready'&&!guestModeLoading&&!attemptStarting)} cloudNotice={[rolloverMessage,cloudMessage?withAvailabilityNotice(cloudMessage,cloudStatus==='error'):''].filter(Boolean).join(' ')} completedResultConfirmed={resultConfirmed} completedEarnings={resultConfirmed?todayDailyEarnings(displayState):null} lockState={storefrontLockState} signedIn={signedIn} onAccount={openAccount} onEnterStore={enterStore}/>}/>
      <Route path="/igra" element={<TimedQuestionView state={state} onAnswer={handleTimedAnswer} onTimeout={handleTimedTimeout} onNext={handleTimedNext} onFinish={date=>finishTimedResult(date)} challengeLoading={Boolean(guestModeLoading||cloudStatus==='loading'||cloudStatus==='error')} challengeLocked={cloudStatus==='locked'} customerLabel={user&&!user.is_anonymous?(displayName??'Prijavljeni igrač'):'Gost'}/>}/>
      <Route path="/rezultat" element={<TimedResults state={displayState} syncStatus={syncStatus} syncMessage={syncMessage} onRetrySync={()=>void finishTimedResult(state.timedDaily?.date??state.daily.date,state.timedDaily??undefined)} customerLabel={user&&!user.is_anonymous?(displayName??'Prijavljeni igrač'):'Gost'} isGuest={Boolean(user?.is_anonymous)} onAccount={openRegistration} animateCompletion={completionAnimationPending} onCompletionAnimationEnd={()=>setCompletionAnimationPending(false)} resultConfirmed={resultConfirmed} resultLoading={cloudStatus==='loading'||guestModeLoading} resultMessage={cloudMessage}/>}/>
      <Route path="/statistika" element={<StatisticsLedger state={statisticsState} today={displayState.daily.date} displayName={displayName} highestTitle={highestTitle} loading={statsLoading} error={statsError} isGuest={Boolean(user?.is_anonymous)} onRetry={()=>setConnectionEpoch(epoch=>epoch+1)} onRegister={openRegistration}/>}/>
      <Route path="/privatnost" element={<PrivacyPage/>}/>
      <Route path="/uvjeti" element={<TermsPage/>}/>
    </Routes>
    <RouteFooter/>
    <Modal open={how} onClose={()=>setHow(false)}/>
    {loyaltyOpen&&<LoyaltyCardDialog key={`${user?.id??'guest'}:${displayName??''}`} open onClose={()=>setLoyaltyOpen(false)} onSignOut={signOut} onSaveUsername={saveUsername} displayName={displayName} highestTitle={hasServerAccountData?highestTitle:null} todayTitle={hasServerAccountData?todayTitle:null} stats={hasServerAccountData?displayState:null}/>}
    <AuthDialog key={`${authInitialMode}-${authOpen}`} open={authOpen} initialMode={authInitialMode} onClose={()=>{setAuthOpen(false);setPasswordRecovery(false)}} signedIn={Boolean(user&&!user.is_anonymous)} isAnonymous={Boolean(user?.is_anonymous)} email={user?.email} passwordRecovery={passwordRecovery} onRecoveryComplete={()=>setPasswordRecovery(false)} onBeforeAccountSwitch={authorizeBrowserClaimHandoff} onSignOut={signOut}/>
  </AppShell></BrowserRouter>
}
