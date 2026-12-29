// Load Supabase from a primary CDN with a fallback. A failed module import
// previously prevented the login submit handler from being registered at all.
let createClient;
try {
  ({ createClient } = await import("https://esm.sh/@supabase/supabase-js@2"));
} catch (primaryImportError) {
  console.warn("Primary Supabase CDN unavailable; trying fallback:", primaryImportError);
  try {
    ({ createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm"));
  } catch (fallbackImportError) {
    const loginMessage = document.getElementById("loginMessage");
    if (loginMessage) {
      loginMessage.textContent = "Login service load হয়নি। Internet connection check করে App আবার খুলুন।";
      loginMessage.className = "message error";
    }
    throw fallbackImportError;
  }
}

const SUPABASE_URL = "https://ikjjmiddgpruufxtyqmd.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlramptaWRkZ3BydXVmeHR5cW1kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQxNDI0NTMsImV4cCI6MjEwOTcxODQ1M30.hrN_p2a8iDx1726aV2_3misOIerk1kiQ7nZ8ryxGUcY";
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
const $ = id => document.getElementById(id);
let loginAttemptInProgress = false;
let agentFullInfoShared = false;
async function refreshAgentFullInfoAccess(){
  if(profile?.role!=="counter_operator"||String(profile?.id_type||"").toUpperCase()!=="AGENT"){agentFullInfoShared=false;return false;}
  const {data,error}=await supabase.rpc("busnex_agent_full_info_enabled");
  if(error)throw error;
  agentFullInfoShared=data===true;
  return agentFullInfoShared;
}
let profile = null, activeTrip = null, pastDateTripConfirmed = false, activeStops = [], seatRows = [], seatLayoutRows = [], seatGenderByNumber = new Map(), seatCounterByNumber = new Map(), seatSellerByNumber = new Map(), soldTicketRows = [], soldTicketReadOk = false, selectedSeats = new Set(), pendingSeatHolds = new Set(), selectedCancelIds = new Set(), holdBusy = false, seatHoldTimers = new Map(), holdPollTimer = null, holdPollBusy = false, allTrips = [], selectedTripDate = "", reservationPermissions = new Set(), reservationCounters = [], selectedReservationCounter = "", saleCounters = [], selectedSaleCounter = "", scheduleSeatSummary = new Map(), bookingMode = "sold";

function message(id, text, type="") {
  const el = $(id); el.textContent = text; el.className = "message " + type;
}
function view(id) {
  ["loginView","homeView","tripView"].forEach(x => $(x).classList.toggle("hidden", x !== id));
  $("tripStatusDock").classList.toggle("hidden", id !== "tripView");
  $("signOut").classList.toggle("hidden", id === "loginView");
  $("openWebWorkspace").classList.toggle("hidden", id === "loginView");
}
function roleName(role) {
  return ({counter_operator:"Counter Operator",company_manager:"Company Manager",super_admin:"Super Admin",nb_sub_manager:"NB Sub Manager",dhaka_sub_manager:"Dhaka Sub Manager"})[role] || role || "BUSNEX User";
}
function formatDate(value) {
  return value ? new Date(value).toLocaleString("bn-BD",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Dhaka"}) : "—";
}
function cleanText(value) { return String(value || "").trim(); }
function tripDateKey(value) { return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(value)); }
function isPreviousDayTrip(trip=activeTrip) { return !!trip?.departure_time && tripDateKey(trip.departure_time) < tripDateKey(new Date()); }
function confirmPreviousDayTripSeatAction() {
  if (!isPreviousDayTrip() || pastDateTripConfirmed) return true;
  const accepted = window.confirm("সতর্কতা: এটি আগের দিনের Schedule। ভুল Trip/তারিখে Seat Hold বা Ticket বিক্রি হয়ে যেতে পারে। আপনি কি নিশ্চিত যে এই আগের দিনের Trip-এ Seat ধরতে চান?");
  if (accepted) pastDateTripConfirmed = true;
  return accepted;
}
function tripDateParts(key) { const [year,month,day]=key.split("-").map(Number); return new Date(Date.UTC(year,month-1,day,6)); }
function tripDateLabel(key) { const date=tripDateParts(key); return {weekday:new Intl.DateTimeFormat("bn-BD",{weekday:"short",timeZone:"Asia/Dhaka"}).format(date),day:new Intl.DateTimeFormat("bn-BD",{day:"2-digit",timeZone:"Asia/Dhaka"}).format(date),month:new Intl.DateTimeFormat("bn-BD",{month:"short",timeZone:"Asia/Dhaka"}).format(date),full:new Intl.DateTimeFormat("bn-BD",{dateStyle:"full",timeZone:"Asia/Dhaka"}).format(date)}; }
function tripTime(value) { return value ? new Date(value).toLocaleTimeString("en-US",{hour:"2-digit",minute:"2-digit",hour12:true,timeZone:"Asia/Dhaka"}) : "—"; }
function formatStopTime(value) { if(!value)return ""; const parts=String(value).split(":"); let hour=Number(parts[0]); if(!Number.isFinite(hour))return String(value); const minute=String(parts[1]||"00").slice(0,2).padStart(2,"0"); const suffix=hour>=12?"PM":"AM"; hour=hour%12||12; return String(hour).padStart(2,"0")+":"+minute+" "+suffix; }
function renderSchedule() {
 const days=$("scheduleDays"),summary=$("scheduleSummary"),list=$("tripList");days.innerHTML="";list.innerHTML="";
 const grouped=new Map();allTrips.forEach(trip=>{const key=tripDateKey(trip.departure_time);if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(trip);});
 const todayKey=tripDateKey(new Date());
 if(!grouped.has(todayKey))grouped.set(todayKey,[]);
 const keys=[...grouped.keys()].sort();
 if(!keys.includes(selectedTripDate))selectedTripDate=todayKey;
 keys.forEach(key=>{const label=tripDateLabel(key),button=document.createElement("button");button.type="button";button.className="day-chip"+(key===selectedTripDate?" active":"");button.innerHTML='<span class="day-week"></span><strong class="day-number"></strong><small class="day-month"></small><em class="day-count"></em>';button.querySelector(".day-week").textContent=label.weekday;button.querySelector(".day-number").textContent=label.day;button.querySelector(".day-month").textContent=label.month;button.querySelector(".day-count").textContent=grouped.get(key).length+" trip";button.addEventListener("click",()=>{selectedTripDate=key;renderSchedule();});days.append(button);});
 const trips=grouped.get(selectedTripDate)||[];summary.textContent=tripDateLabel(selectedTripDate).full+" · "+trips.length+"টি শিডিউল";
 trips.forEach(t=>{
  const route=t.route||{},bus=t.bus||{},busIsOff=t.is_active===false,card=document.createElement("article");card.className="trip-card"+(busIsOff?" bus-off":"");
  const top=document.createElement("div");top.className="trip-card-top";
  const coach=document.createElement("span");coach.className="trip-coach";coach.textContent=t.coach_number||bus.registration_number||bus.bus_name||"Coach";
  const fare=document.createElement("strong");fare.className="trip-fare";fare.textContent="৳"+(t.ticket_price??"—");top.append(coach,fare);
  if(busIsOff){const off=document.createElement("div");off.className="bus-off-badge";off.textContent="BUS OFF / OMIT — TICKET SALE STOPPED";card.append(top,off);}else{card.append(top);}
  const title=document.createElement("div");title.className="trip-route";title.textContent=(route.starting_point||"—")+" → "+(route.ending_point||"—");
  const time=document.createElement("div");time.className="trip-time";time.textContent=tripTime(t.departure_time);
  const meta=document.createElement("div");meta.className="trip-meta";
  [route.region||"",bus.bus_name||""].filter(Boolean).forEach(value=>{const span=document.createElement("span");span.textContent=value;meta.append(span);});
  const supervisor=document.createElement("div");supervisor.className="trip-supervisor";
  const supervisorName=document.createElement("strong");supervisorName.textContent="সুপারভাইজার: "+(t.supervisor_name||"নাম দেওয়া নেই");
  supervisor.append(supervisorName);
  if(t.supervisor_phone){const phone=document.createElement("a");phone.href="tel:"+String(t.supervisor_phone).replace(/[^+0-9]/g,"");phone.textContent=t.supervisor_phone;supervisor.append(phone);}
  const stats=document.createElement("div");stats.className="trip-seat-summary";
  const counts=scheduleSeatSummary.get(t.id);
  [["Sold","বিক্রি",counts?.sold],["Available","ফাঁকা",counts?.available],["Reserved","রিজার্ভ",counts?.reserved]].forEach(([key,label,value])=>{
   const item=document.createElement("div");item.className="trip-seat-stat "+key.toLowerCase();const small=document.createElement("small");small.textContent=label;const strong=document.createElement("strong");strong.textContent=Number.isFinite(value)?String(value):"—";item.append(small,strong);stats.append(item);
  });
  const button=document.createElement("button");button.className="primary trip-open";button.textContent=busIsOff?"BUS OFF — বিস্তারিত দেখুন":"সিট ও টিকিট খুলুন";button.addEventListener("click",()=>openTrip(t));
  card.append(title,time,meta,supervisor,stats,button);list.append(card);
 });
}

async function login(login_id, password) {
  const {data,error} = await supabase.functions.invoke("clever-service",{body:{login_id,password}});
  if(error) {
    let detail = error.message || "Login request failed";
    try {
      const response = error.context;
      if (response && typeof response.clone === "function") {
        const payload = await response.clone().json();
        if (payload?.error) detail = payload.error;
        if (payload?.stage) detail += " (" + payload.stage + ")";
      }
    } catch (_) {}
    throw new Error(detail);
  }
  if(!data) throw new Error("সার্ভার থেকে উত্তর পাওয়া যায়নি।");
  const session = data.session || ((data.access_token && data.refresh_token) ? {access_token:data.access_token,refresh_token:data.refresh_token} : null);
  if(session) {
    const {error:e} = await supabase.auth.setSession(session);
    if(e) throw e;
  } else if(data.success !== true) throw new Error(data.error || "লগইন সফল হয়নি।");
  profile = data.profile || null;
  if(!profile) {
    const {data:u,error:ue} = await supabase.auth.getUser();
    if(ue) throw ue;
    if(!u?.user) throw new Error("Auth session পাওয়া যায়নি।");
    const {data:p,error:pe} = await supabase.from("profiles")
      .select("id,login_id,full_name,role,id_type,company_id,counter_id,default_boarding_point,region,schedule_regions,is_active,mobile_number")
      .eq("id",u.user.id).maybeSingle();
    if(pe) throw pe; profile = p;
  }
  if(!profile) throw new Error("আপনার BUSNEX Profile পাওয়া যায়নি।");
  if(profile.role==="counter_operator"&&!profile.id_type){const {data:counterKind,error:counterKindError}=await supabase.from("profiles").select("id_type,counter_id").eq("id",profile.id).maybeSingle();if(counterKindError)throw counterKindError;profile={...profile,...(counterKind||{})};}
  if(profile.is_active === false) throw new Error("এই Login ID বর্তমানে বন্ধ রয়েছে।");
  const allowedRoles=["counter_operator","company_manager","super_admin","nb_sub_manager","dhaka_sub_manager"];
  if(!allowedRoles.includes(profile.role)) throw new Error("এই BUSNEX App-এ আপনার Role এখনো অনুমোদিত নয়।");
  if(profile.role==="counter_operator"&&(!profile.company_id||!profile.counter_id)) throw new Error("আপনার Company বা Counter Assignment পাওয়া যায়নি।");
  if(["company_manager","nb_sub_manager","dhaka_sub_manager"].includes(profile.role)&&!profile.company_id) throw new Error("আপনার Company Assignment পাওয়া যায়নি।");
  agentFullInfoShared=false;
  if(profile.role==="counter_operator"&&String(profile.id_type||"").toUpperCase()==="AGENT"){const {data,error}=await supabase.rpc("busnex_agent_full_info_enabled");if(error)throw error;agentFullInfoShared=data===true;}
}

$("loginForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const button=$("loginButton");
  const loginInput=$("loginId"),passwordInput=$("password");
  const submittedLoginId=loginInput.value.trim().toUpperCase();
  const submittedPassword=passwordInput.value;
  // Validate in the app so iOS browsers do not show a native tooltip or
  // silently stop the submit event before BUSNEX can explain the problem.
  if(!submittedLoginId || !submittedPassword){
    message("loginMessage",!submittedLoginId && !submittedPassword
      ? "Login ID ও Password লিখুন।"
      : (!submittedLoginId ? "আপনার Login ID লিখুন।" : "আপনার Password লিখুন।"),"error");
    (!submittedLoginId ? loginInput : passwordInput).focus({preventScroll:true});
    return;
  }
  loginInput.value=submittedLoginId;
  loginAttemptInProgress=true;
  button.disabled=true;button.textContent="লগইন হচ্ছে...";message("loginMessage","সার্ভারের সঙ্গে সংযোগ হচ্ছে…","");
  try{
    await login(submittedLoginId,submittedPassword);
    if(!profile)throw new Error("Login সফল হলেও Profile পাওয়া যায়নি।");
    $("hello").textContent="স্বাগতম, "+(profile.full_name||profile.login_id);
    let identityText=roleName(profile.role);
    if(profile.counter_id&&profile.company_id){
      try{
        const {data:assignedCounter,error:counterError}=await supabase.from("counters").select("name").eq("id",profile.counter_id).eq("company_id",profile.company_id).maybeSingle();
        if(counterError)throw counterError;
        if(assignedCounter?.name)identityText+=" · "+assignedCounter.name;
      }catch(counterLookupError){console.warn("Assigned counter name unavailable:",counterLookupError);}
    }
    $("identity").textContent=identityText+" · "+profile.login_id;
    view("homeView");
    message("tripMessage","Login সফল হয়েছে। Schedule লোড হচ্ছে…","ok");
    // Do not keep the login screen waiting for schedule/network queries.
    Promise.resolve().then(()=>loadTrips()).catch(loadError=>{
      console.error("Post-login schedule load failed:",loadError);
      message("tripMessage","Login হয়েছে, কিন্তু Schedule লোড হয়নি: "+(loadError?.message||"আবার রিফ্রেশ করুন।"),"error");
    });
  }catch(err){
    // Keep the submitted credentials visible after a failed attempt.
    loginInput.value=submittedLoginId;
    passwordInput.value=submittedPassword;
    message("loginMessage",err.message||"লগইন করা যায়নি।","error");
    passwordInput.focus({preventScroll:true});
  }finally{
    loginAttemptInProgress=false;
    button.disabled=false;button.textContent="লগইন করুন";
  }
});
window.__BUSNEX_COUNTER_READY = true;

function renderRoleTools() {
  const role=profile?.role;
  const isCounter=role==="counter_operator";
  $("roleTools").classList.toggle("hidden",isCounter);
  $("counterSchedule").classList.toggle("hidden",!["counter_operator","company_manager"].includes(role));
  $("tripList").classList.toggle("hidden",!["counter_operator","company_manager"].includes(role));
  if(isCounter)return;
  const configs={
    company_manager:{title:"Company Manager Workspace",description:"আপনার Company-এর management কাজগুলো role অনুযায়ী সাজানো।",cards:[["📊","Company Dashboard","Company-এর dashboard ও operational overview"],["🚌","Trip Management","Schedule তৈরি, edit ও trip পরিচালনা"],["👥","Counter & Operator IDs","Counter, operator ID ও access management"],["📢","Company Notice","নিজের Company-এর notice পরিচালনা"],["৳","Billing","Company billing ও payment details"],["🎟️","Ticket Booking","Web-এর booking ও ticket workflow"]]},
    super_admin:{title:"Super Admin Workspace",description:"Global tools ও company-wise management access।",cards:[["🌐","Global Dashboard","Company নির্বাচন ও global overview"],["🏢","Company Management","Company workspace ও settings"],["👤","User & ID Management","User role ও account management"],["৳","Billing Control","Company-wise billing control"],["⚙️","System Settings","Global settings ও admin tools"],["🎟️","Ticket Operations","Company workspace-এ ticket operations"]]},
    nb_sub_manager:{title:"NB Sub Manager",description:"NB region-এর অনুমোদিত schedule ও operations।",cards:[["🗓️","NB Schedule","NB region-এর schedule ও trip list"],["🪑","Seat & Trip Sheet","অনুমোদিত seat layout ও trip sheet"],["🎟️","Ticket / Reservation","আপনার permission অনুযায়ী ticket workflow"],["🔐","Access Rules","Company ও region permission web-এ যাচাই হবে"]]},
    dhaka_sub_manager:{title:"Dhaka Sub Manager",description:"Dhaka region-এর অনুমোদিত schedule ও operations।",cards:[["🗓️","Dhaka Schedule","Dhaka region-এর schedule ও trip list"],["🪑","Seat & Trip Sheet","অনুমোদিত seat layout ও trip sheet"],["🎟️","Ticket / Reservation","আপনার permission অনুযায়ী ticket workflow"],["🔐","Access Rules","Company ও region permission web-এ যাচাই হবে"]]}
  };
  const cfg=configs[role];if(!cfg)return;
  $("roleToolsTitle").textContent=cfg.title;$("roleToolsDescription").textContent=cfg.description;
  const grid=$("roleToolsGrid");grid.innerHTML="";
  cfg.cards.forEach(([icon,title,desc])=>{const a=document.createElement("a");a.className="role-tool-card";a.href="https://busnex.vercel.app/";a.target="_self";a.rel="noopener noreferrer";const i=document.createElement("span");i.className="role-tool-icon";i.textContent=icon;const h=document.createElement("strong");h.textContent=title;const p=document.createElement("small");p.textContent=desc;a.append(i,h,p);grid.append(a);});
}

async function fetchAllSummaryRows(queryFactory) {
 const rows=[],pageSize=1000;
 for(let offset=0;offset<100000;offset+=pageSize){
  const {data,error}=await queryFactory().range(offset,offset+pageSize-1);
  if(error)throw error;
  const batch=data||[];rows.push(...batch);
  if(batch.length<pageSize)break;
 }
 return rows;
}

async function loadTrips() {
 renderRoleTools();
 if(!["counter_operator","company_manager"].includes(profile?.role)){$("tripList").innerHTML="";$("scheduleDays").innerHTML="";$("scheduleSummary").textContent="";message("tripMessage","এই Role-এর জন্য App Schedule এখনো চালু নেই।","ok");return;}
 $("tripList").innerHTML='<div class="empty">শিডিউল লোড হচ্ছে...</div>';message("tripMessage","");
 const now=new Date(),end=new Date(now.getTime()+30*86400000);
 const [localYear,localMonth,localDay]=tripDateKey(now).split("-").map(Number);
 const historyStart=new Date(Date.UTC(localYear,localMonth-1,localDay-2,-6));
 try {
  let request=supabase.from("trips").select("id,company_id,departure_time,arrival_time,ticket_price,status,is_active,coach_number,supervisor_name,supervisor_phone,route:routes!inner(starting_point,ending_point,region),bus:buses(bus_name,registration_number,total_seats)").eq("company_id",profile.company_id).is("archived_at",null).gte("departure_time",historyStart.toISOString()).lt("departure_time",end.toISOString()).order("departure_time",{ascending:true}).limit(300);
  if(profile.role==="counter_operator") {
   const assigned=Array.isArray(profile.schedule_regions)?profile.schedule_regions:(profile.region?[profile.region]:[]);
   const allowed=[...new Set(assigned.map(region=>String(region||"").trim().toUpperCase()).filter(region=>["NB","DHAKA","SB"].includes(region)))];
   if(!allowed.length) throw new Error("এই Counter ID-এর Schedule Region সেট করা নেই। Company Manager-এর সঙ্গে যোগাযোগ করুন।");
   request=request.in("route.region",allowed);
  }
  const timeout=new Promise((_,reject)=>setTimeout(()=>reject(new Error("শিডিউল সার্ভার থেকে আসতে ১৫ সেকেন্ডের বেশি সময় লাগছে। Internet connection পরীক্ষা করে রিফ্রেশ করুন।")),15000));
  const {data,error}=await Promise.race([request,timeout]);
  if(error)throw error;
  allTrips=data||[];
  scheduleSeatSummary=new Map();
  if(allTrips.length){
   const tripIds=allTrips.map(trip=>trip.id);
   const [seatSummaryRows,ticketSummaryRows]=await Promise.all([
    fetchAllSummaryRows(()=>supabase.from("trip_seats").select("trip_id,seat_number,status,reservation_id,hold_until").in("trip_id",tripIds)),
    fetchAllSummaryRows(()=>supabase.from("tickets").select("trip_id,seat_number").in("trip_id",tripIds).eq("status","sold")).catch(error=>{console.warn("Sold ticket summary unavailable; using trip seat status:",error);return null;})
   ]);
   const seatsByTrip=new Map(),soldByTrip=new Map(),now=Date.now();
   const seatKey=value=>String(value??"").trim().toUpperCase();
   const ensureSummary=tripId=>{
    if(!seatsByTrip.has(tripId))seatsByTrip.set(tripId,{total:new Set(),sold:new Set(),reserved:new Set(),blocked:new Set(),held:new Set(),available:new Set()});
    return seatsByTrip.get(tripId);
   };
   seatSummaryRows.forEach(seat=>{
    const count=ensureSummary(seat.trip_id),key=seatKey(seat.seat_number),status=String(seat.status||"").toLowerCase();
    if(!key)return;
    count.total.add(key);
    if(seat.reservation_id||status==="reserved")count.reserved.add(key);
    else if(["sold","male_sold","female_sold","sold_male","sold_female"].includes(status))count.sold.add(key);
    else if(status==="blocked")count.blocked.add(key);
    else if(status==="held"&&seat.hold_until&&new Date(seat.hold_until).getTime()>now)count.held.add(key);
    else if(status==="available"||status==="held")count.available.add(key);
   });
   (ticketSummaryRows||[]).forEach(ticket=>{
    const tripId=ticket.trip_id,key=seatKey(ticket.seat_number);
    if(!key)return;
    if(!soldByTrip.has(tripId))soldByTrip.set(tripId,new Set());
    soldByTrip.get(tripId).add(key);
   });
   allTrips.forEach(trip=>{
    const count=ensureSummary(trip.id),ticketSeats=soldByTrip.get(trip.id)||new Set();
    ticketSeats.forEach(key=>count.sold.add(key));
    count.sold.forEach(key=>{count.available.delete(key);count.reserved.delete(key);count.blocked.delete(key);count.held.delete(key);});
    count.reserved.forEach(key=>{count.available.delete(key);count.blocked.delete(key);count.held.delete(key);});
    count.blocked.forEach(key=>{count.available.delete(key);count.held.delete(key);});
    count.held.forEach(key=>count.available.delete(key));
    const summary={
     sold:count.sold.size,
     available:count.available.size,
     reserved:count.reserved.size
    };
    scheduleSeatSummary.set(trip.id,summary);
   });
  }
  selectedTripDate=tripDateKey(new Date());
  renderSchedule();
  message("tripMessage",allTrips.length+"টি শিডিউল পাওয়া গেছে · তারিখ নির্বাচন করে দেখুন","ok");
 } catch(error) {
  allTrips=[];$("scheduleDays").innerHTML="";$("scheduleSummary").textContent="";
  $("tripList").innerHTML='<div class="empty">শিডিউল আনা যায়নি। নিচের বার্তাটি দেখুন এবং রিফ্রেশ করুন।</div>';
  message("tripMessage","শিডিউল লোড হয়নি: "+(error?.message||"অজানা সার্ভার সমস্যা"),"error");
 }
}

function updateTripDock() {
  if (!activeTrip) return;
  const route = activeTrip.route || {}, bus = activeTrip.bus || {};
  const put = (id, value) => { const el = $(id); if (el) el.textContent = value; };
  put("tripDockRoute", (route.starting_point || "—") + " → " + (route.ending_point || "—"));
  put("tripDockMeta", (activeTrip.coach_number || bus.registration_number || bus.bus_name || "Coach") + " · " + tripTime(activeTrip.departure_time));
  const counts = { available: 0, sold: 0, reserved: 0, held: 0, blocked: 0 };
  seatRows.forEach(seat => {
    let status = seat.reservation_id ? "reserved" : String(seat.status || "unknown").toLowerCase();
    if (["male_sold", "female_sold", "sold_male", "sold_female"].includes(status)) status = "sold";
    if (Object.prototype.hasOwnProperty.call(counts, status)) counts[status]++;
  });
  const soldTicketNumbers=new Set((soldTicketRows||[]).map(ticket=>String(ticket.seat_number).trim().toUpperCase()));
  if(soldTicketReadOk&&!(profile?.role==="counter_operator"&&String(profile?.id_type||"").toUpperCase()==="AGENT"))counts.sold=soldTicketNumbers.size;
  const total = seatRows.length;
  const countEl = $("tripDockCounts");
  if (countEl) countEl.innerHTML = [["Total", total], ["Available", counts.available], ["Sold", counts.sold], ["Reserved", counts.reserved], ["Blocked", counts.blocked]].map(([label, value]) => "<span>" + label + "<b>" + value + "</b></span>").join("");
  put("tripDockSupervisor", activeTrip.supervisor_name || activeTrip.supervisor || "—");
  const phone = $("tripDockSupervisorPhone");
  if (phone) {
    const number = cleanText(activeTrip.supervisor_phone);
    phone.classList.toggle("hidden", !number);
    phone.href = number ? "tel:" + number.replace(/[^+0-9]/g, "") : "#";
    phone.textContent = number ? "Call " + number : "Call Supervisor";
  }
}

async function openTrip(trip) {
  if(holdPollTimer){clearInterval(holdPollTimer);holdPollTimer=null;}
  seatHoldTimers.forEach(timer=>clearTimeout(timer));seatHoldTimers.clear();
  activeTrip=trip; pastDateTripConfirmed=false; selectedSeats.clear(); activeStops=[];
  const route=trip.route||{}, bus=trip.bus||{};
  $("tripDetails").innerHTML="";
  const h=document.createElement("h2"); h.textContent=(route.starting_point||"—")+" → "+(route.ending_point||"—");
  const p=document.createElement("p"); p.textContent=formatDate(trip.departure_time)+" · "+(trip.coach_number||bus.registration_number||"")+" · Fare ৳"+trip.ticket_price;
  $("tripDetails").append(h,p);if(trip.is_active===false){const offBanner=document.createElement("div");offBanner.className="bus-off-banner";offBanner.textContent="BUS OFF / OMIT — এই Schedule বন্ধ আছে। নতুন Ticket বিক্রি ও Reservation করা যাবে না। Schedule এবং আগের Sold Ticket-এর তথ্য অক্ষত আছে।";$("tripDetails").append(offBanner);}const statusButton=document.createElement("button");statusButton.type="button";statusButton.className="secondary trip-status-button";statusButton.textContent="Trip Status ও Supervisor";statusButton.addEventListener("click",showTripStatus);$("tripDetails").append(statusButton);view("tripView");updateTripDock();
  try{const {error}=await supabase.rpc("busnex_release_own_trip_seat_holds",{p_trip_id:trip.id});if(error)console.warn("Own old holds cleanup failed:",error);}catch(e){console.warn("Own old holds cleanup failed:",e);}
  try{const {error}=await supabase.rpc("busnex_expire_trip_seat_holds",{p_trip_id:trip.id});if(error)console.warn("Expired holds cleanup failed:",error);}catch(e){console.warn("Expired holds cleanup failed:",e);}
  // Load boarding stops first so Reservation cutoff is calculated from the first boarding point.
  await loadStops();
  await Promise.all([loadSaleCounters(),loadSeats({expireHolds:false}),loadReservationAccess()]);
  setReservationAvailability();
  startSeatHoldPolling();
  updateBookingModeUI();
  const off=trip.is_active===false;$("sellButton").classList.toggle("hidden",off);$("reserveButton").classList.toggle("hidden",off);
}

async function loadStops() {
  const {data,error}=await supabase.from("trip_stops")
    .select("id,stop_name,stop_type,stop_order,scheduled_time,is_active")
    .eq("trip_id",activeTrip.id).eq("is_active",true).order("stop_order",{ascending:true});
  if(error) { message("actionMessage","Boarding/Dropping point লোড হয়নি: "+error.message,"error"); return; }
  activeStops=data||[];
  const boarding=activeStops.filter(x=>["boarding","both"].includes(x.stop_type)), dropping=activeStops.filter(x=>["dropping","both"].includes(x.stop_type));
  const fill=(id,items,placeholder)=>{
    const select=$(id);select.innerHTML="";
    const first=document.createElement("option");first.value="";first.textContent=placeholder;select.append(first);
    items.forEach(x=>{const opt=document.createElement("option");opt.value=x.id;opt.textContent=x.stop_name+(x.scheduled_time?" · "+formatStopTime(x.scheduled_time):"");select.append(opt);});
  };
  fill("boardingStop",boarding,"Boarding Point নির্বাচন করুন");
  fill("droppingStop",dropping,"Dropping Point নির্বাচন করুন");
  const def=profile.default_boarding_point;
  if(def){const opt=[...$("boardingStop").options].find(x=>x.textContent.split(" · ")[0]===def);if(opt)$("boardingStop").value=opt.value;}
  if(!boarding.length||!dropping.length)message("actionMessage","এই ট্রিপে সক্রিয় Boarding/Dropping Stop নেই। Manager-কে Stop যোগ করতে বলুন।","error");
  setDefaultReservationTill();
}

async function loadSeats(options = {}) {
  const {refreshAccess=true,refreshLayout=true,refreshTicketDetails=true,expireHolds=true}=options;
  // Clear expired holds server-side before rendering, including after manual refresh.
  if(expireHolds&&activeTrip?.id){const {error:expiryError}=await supabase.rpc("busnex_expire_trip_seat_holds",{p_trip_id:activeTrip.id});if(expiryError)throw expiryError;}
  const previousSeatView=JSON.stringify([seatRows,soldTicketRows,seatLayoutRows]);
  if(!seatRows.length)message("seatMessage","সিটের অবস্থা লোড হচ্ছে...");
  if(refreshAccess&&profile?.role==="counter_operator"&&String(profile?.id_type||"").toUpperCase()==="AGENT")await refreshAgentFullInfoAccess();
  let ticketQuery=supabase.from("tickets").select("id,seat_number,passenger_name,passenger_phone,passenger_gender,ticket_price,discount_amount,paid_price,created_at,counter_id,sold_by,status").eq("trip_id",activeTrip.id).eq("status","sold").order("seat_number",{ascending:true});
  if(profile?.role==="counter_operator"&&String(profile?.id_type||"").toUpperCase()==="AGENT"&&!agentFullInfoShared)ticketQuery=ticketQuery.eq("counter_id",profile.counter_id);
  const [seatResult,ticketResult,layoutResult]=await Promise.all([
    supabase.from("trip_seats").select("seat_number,status,hold_until,held_by,held_counter_id,reservation_id").eq("trip_id",activeTrip.id).order("seat_number",{ascending:true}),
    refreshTicketDetails ? ticketQuery : Promise.resolve({data:soldTicketRows,error:null}),
    refreshLayout ? supabase.from("trip_seat_layouts").select("seat_number,row_label,seat_position,seat_order").eq("trip_id",activeTrip.id).order("seat_order",{ascending:true}) : Promise.resolve({data:seatLayoutRows,error:null})
  ]);
  if(seatResult.error){message("seatMessage","সিট লোড হয়নি: "+seatResult.error.message,"error");return;}
  seatRows=seatResult.data||[];
  seatGenderByNumber=new Map();seatCounterByNumber=new Map();seatSellerByNumber=new Map();
  soldTicketReadOk=!ticketResult.error;
  if(ticketResult.error)console.warn("Sold ticket details unavailable:",ticketResult.error);
  soldTicketRows=ticketResult.data||[];
  // Agent IDs receive only seat gender + selling-counter metadata for company-wide seat colouring.
  if(profile?.role==="counter_operator"&&String(profile?.id_type||"").toUpperCase()==="AGENT"){
    const {data:genderRows,error:genderError}=await supabase.rpc("busnex_get_agent_trip_seat_genders",{p_trip_id:activeTrip.id});
    if(genderError)console.warn("Agent seat gender metadata unavailable:",genderError);
    else (genderRows||[]).forEach(row=>{
      const key=String(row.seat_number||"").trim().toUpperCase();
      const raw=String(row.passenger_gender||"").trim().toLowerCase();
      const gender=["female","f","woman","নারী","মহিলা","মেয়ে","মেয়ে","ছাত্রী"].includes(raw)?"female":
        (["male","m","man","পুরুষ","ছেলে","ছাত্র"].includes(raw)?"male":"");
      if(key&&gender)seatGenderByNumber.set(key,gender);
      if(key&&row.counter_id)seatCounterByNumber.set(key,row.counter_id);
    });
  }
  const normalizeGender=value=>{
    const raw=String(value||"").trim().toLowerCase();
    if(["male","m","man","পুরুষ","ছেলে","ছাত্র"].includes(raw))return "male";
    if(["female","f","woman","নারী","মহিলা","মেয়ে","মেয়ে","ছাত্রী"].includes(raw))return "female";
    return "";
  };
  soldTicketRows.forEach(row=>{const key=String(row.seat_number).trim().toUpperCase(),gender=normalizeGender(row.passenger_gender);if(gender)seatGenderByNumber.set(key,gender);if(row.counter_id)seatCounterByNumber.set(key,row.counter_id);if(row.sold_by)seatSellerByNumber.set(key,row.sold_by);});
  // Re-apply authoritative company-wide metadata for Agent IDs after local ticket rows.
  if(profile?.role==="counter_operator"&&String(profile?.id_type||"").trim().toUpperCase()==="AGENT"){
    const {data:agentGenderRows,error:agentGenderError}=await supabase.rpc("busnex_get_agent_trip_seat_genders",{p_trip_id:activeTrip.id});
    if(agentGenderError)console.error("Agent seat gender metadata failed:",agentGenderError);
    else (agentGenderRows||[]).forEach(row=>{
      const key=String(row.seat_number||"").trim().toUpperCase();
      const raw=String(row.passenger_gender||"").trim().toLowerCase();
      const gender=raw.includes("female")||["f","woman","নারী","মহিলা","মেয়ে","মেয়ে","ছাত্রী"].includes(raw)?"female":
        (raw.includes("male")||["m","man","পুরুষ","ছেলে","ছাত্র"].includes(raw)?"male":"");
      if(key&&gender)seatGenderByNumber.set(key,gender);
      if(key&&row.counter_id)seatCounterByNumber.set(key,row.counter_id);
    });
  }
  seatLayoutRows=!layoutResult.error&&layoutResult.data?.length?layoutResult.data:[];
  if(seatLayoutRows.length) {
    const order=new Map(seatLayoutRows.map((row,index)=>[String(row.seat_number),Number.isFinite(Number(row.seat_order))?Number(row.seat_order):index]));
    seatRows.sort((a,b)=>(order.get(String(a.seat_number))??Number.MAX_SAFE_INTEGER)-(order.get(String(b.seat_number))??Number.MAX_SAFE_INTEGER));
  } else {
    seatRows.sort((a,b)=>String(a.seat_number).localeCompare(String(b.seat_number),undefined,{numeric:true,sensitivity:"base"}));
  }
  selectedSeats.forEach(n=>{const row=seatRows.find(x=>x.seat_number===n);if(!row||row.reservation_id||((row.status||"").toLowerCase()!=="available"&& !((row.status||"").toLowerCase()==="held"&&row.held_by===profile.id&&row.hold_until&&new Date(row.hold_until)>new Date())))selectedSeats.delete(n);});
  seatRows.forEach(s=>{if((s.status||"").toLowerCase()==="held"&&s.held_by===profile.id&&s.hold_until&&new Date(s.hold_until)>new Date()){selectedSeats.add(s.seat_number);startSeatHoldTimer(s.seat_number,s.hold_until);}});
  if(!seatRows.length){message("seatMessage","এই ট্রিপের সিট পাওয়া যায়নি।","error");return;}
  message("seatMessage",seatRows.length+"টি সিট পাওয়া গেছে। Available সিট চাপ দিয়ে নির্বাচন করুন (সর্বোচ্চ ৮টি)।","ok");
  const nextSeatView=JSON.stringify([seatRows,soldTicketRows,seatLayoutRows]);
  if(nextSeatView!==previousSeatView)renderSeats();
  updateTripDock();
 }
 function updateSelectedFareSummary(){
 const seats=[...selectedSeats].sort((a,b)=>String(a).localeCompare(String(b),undefined,{numeric:true}));
 const fare=Math.max(0,Number(activeTrip?.ticket_price)||0);
 const discount=Math.max(0,Number($("discountAmount")?.value)||0);
 const safeDiscount=Math.min(discount,fare);
 const groupFare=fare*seats.length,totalDiscount=safeDiscount*seats.length,finalFare=groupFare-totalDiscount;
 $("fareSeatCount").textContent=seats.length+" Seat";
 $("fareGroupTotal").textContent="৳"+groupFare.toFixed(2);
 $("fareDiscountTotal").textContent="৳"+totalDiscount.toFixed(2);
 $("fareFinalTotal").textContent="৳"+finalFare.toFixed(2);
 const breakdown=$("fareSeatBreakdown");breakdown.innerHTML="";
 if(!seats.length){breakdown.textContent="Seat নির্বাচন করলে Fare এখানে দেখা যাবে।";return;}
 seats.forEach(seat=>{
  const row=document.createElement("div");row.className="fare-seat-row";
  const label=document.createElement("span");label.textContent="Seat "+seat;
  const amount=document.createElement("strong");amount.textContent="৳"+fare.toFixed(2)+" − ৳"+safeDiscount.toFixed(2)+" = ৳"+(fare-safeDiscount).toFixed(2);
  row.append(label,amount);breakdown.append(row);
 });
}
function renderSeats() {
 const grid=$("seatGrid");grid.innerHTML="";const seatByNumber=new Map(seatRows.map(seat=>[String(seat.seat_number),seat]));const layout=seatLayoutRows.filter(row=>seatByNumber.has(String(row.seat_number)));
 const isSleeperLayout=layout.length===30&&"ABCDEFGHIJ".split("").every((label,rowIndex)=>{
  const items=layout.filter(item=>String(item.row_label)===label);
  const prefix=rowIndex<5?label:"ABCDE"[rowIndex-5];
  const suffixes=rowIndex<5?["1","2","3"]:["4","5","6"];
  return items.length===3&&suffixes.every((suffix,index)=>
   items.some(item=>String(item.seat_number)===prefix+"-"+suffix&&Number(item.seat_position)===[1,3,4][index])
  );
 });
 const renderSeat=s=>{s=s||{seat_number:""};const b=document.createElement("button");b.type="button";b.className="seat";const seatKey=String(s.seat_number).trim().toUpperCase(),status=(s.status||"available").toLowerCase(),effectiveStatus=s.reservation_id?"reserved":status,gender=seatGenderByNumber.get(seatKey)||(["female_sold","sold_female"].includes(status)?"female":(["male_sold","sold_male"].includes(status)?"male":"")),sellerCounter=seatCounterByNumber.get(seatKey),sellerId=seatSellerByNumber.get(seatKey),isSold=["sold","male_sold","female_sold","sold_male","sold_female"].includes(effectiveStatus),isOwnSale=(profile?.role==="counter_operator"&&sellerCounter===profile.counter_id)||(["company_manager","super_admin"].includes(profile?.role)&&sellerId===profile.id);if(selectedSeats.has(s.seat_number))b.classList.add("selected");else if(isSold){b.classList.add("sold");if(!isOwnSale){b.classList.add("other-sold");if(gender==="female")b.classList.add("sold-other-female");else if(gender==="male")b.classList.add("sold-other-male");}else if(gender==="female")b.classList.add("own-female-sold");else if(gender==="male")b.classList.add("own-male-sold");else b.classList.add("sold-unknown");}else if(effectiveStatus==="held")b.classList.add("held");else if(effectiveStatus==="reserved")b.classList.add("reserved");else if(effectiveStatus==="blocked")b.classList.add("blocked");else if(effectiveStatus==="available")b.classList.add("available");else b.classList.add("unknown");if(isSold){const isAgentOtherCounter=profile?.role==="counter_operator"&&String(profile?.id_type||"").trim().toUpperCase()==="AGENT"&&String(sellerCounter||"")!==String(profile?.counter_id||"");const ownColour=isAgentOtherCounter&&gender==="female"?"#FF1493":(isOwnSale?(gender==="female"?"#fbcfe8":"#6ee7b7"):(gender==="female"?"#FF1493":"#ef4444"));const ownBorder=isAgentOtherCounter&&gender==="female"?"#C71585":(isOwnSale?(gender==="female"?"#ec4899":"#34d399"):(gender==="female"?"#C71585":"#dc2626"));const ownText=isAgentOtherCounter&&gender==="female"?"#ffffff":(isOwnSale&&gender==="female"?"#831843":(isOwnSale?"#064e3b":"#ffffff"));b.style.setProperty("background-color",ownColour,"important");b.style.setProperty("background-image","none","important");b.style.setProperty("border","2px solid "+ownBorder,"important");b.style.setProperty("color",ownText,"important");}else if(effectiveStatus==="reserved"){b.style.setProperty("background-color","#1e3a8a","important");b.style.setProperty("background-image","none","important");b.style.setProperty("border","2px solid #172554","important");b.style.setProperty("color","#ffffff","important");}b.textContent=s.seat_number;b.disabled=holdBusy||pendingSeatHolds.has(s.seat_number)||(activeTrip?.is_active===false&&effectiveStatus==="available");b.setAttribute("aria-label","Seat "+s.seat_number+" · "+effectiveStatus+(activeTrip?.is_active===false?" · BUS OFF":""));b.title=selectedSeats.has(s.seat_number)?"Selected · ছাড়াতে চাপ দিন":effectiveStatus==="available"?"Seat নির্বাচন করুন":"বিক্রির/সিটের বিস্তারিত দেখতে চাপ দিন";b.addEventListener("click",()=>{if(selectedSeats.has(s.seat_number)||effectiveStatus==="available")toggleSeat(s,b);else if(isSold&&profile?.role==="counter_operator"&&String(profile?.id_type||"").toUpperCase()==="AGENT"&&sellerCounter!==profile.counter_id)return;else showSeatDetails(s);});return b;};
 if(layout.length){const rows=new Map();layout.forEach(item=>{const key=String(item.row_label??"");if(!rows.has(key))rows.set(key,[]);rows.get(key).push(item);});[...rows.entries()].sort((a,b)=>Math.min(...a[1].map(x=>x.seat_order))-Math.min(...b[1].map(x=>x.seat_order))).forEach(([label,items])=>{
 if(isSleeperLayout&&label==="F"){
  const divider=document.createElement("div");divider.className="sleeper-deck-divider";
  divider.setAttribute("aria-hidden","true");
  divider.style.cssText="width:100%;height:0;border-top:2px solid #d7e2d9;margin:8px 0;flex:0 0 auto;pointer-events:none;";
  grid.append(divider);
 }
 const row=document.createElement("div");row.className="bus-row";const rowTag=document.createElement("span");rowTag.className="row-tag";rowTag.textContent=label==="@"?"":label;row.append(rowTag);const left=document.createElement("div");left.className="seat-side left";const aisle=document.createElement("div");aisle.className="seat-aisle";const right=document.createElement("div");right.className="seat-side right";const sorted=items.slice().sort((a,b)=>Number(a.seat_position)-Number(b.seat_position));const lastFive=sorted.length===5;const leftItems=sorted.filter(x=>Number(x.seat_position)<=2);const centerItem=lastFive?sorted.find(x=>Number(x.seat_position)===5):null;const rightItems=sorted.filter(x=>Number(x.seat_position)>=3&&(!lastFive||Number(x.seat_position)!==5));leftItems.forEach(item=>left.append(renderSeat(seatByNumber.get(String(item.seat_number)))));rightItems.forEach(item=>right.append(renderSeat(seatByNumber.get(String(item.seat_number)))));if(centerItem){aisle.classList.add("has-center-seat");const centerSeat=renderSeat(seatByNumber.get(String(centerItem.seat_number)));centerSeat.classList.add("aisle-center-seat");aisle.append(centerSeat);}row.append(left,aisle,right);grid.append(row);});}
 else{const fallback=document.createElement("div");fallback.className="seat-fallback";seatRows.forEach(s=>fallback.append(renderSeat(s)));grid.append(fallback);}
 $("selectedSeatText").textContent=selectedSeats.size?[...selectedSeats].join(", "):"কোনো Seat নির্বাচন করা হয়নি";$("selectedCount").textContent=selectedSeats.size+"/8";$("sellButton").disabled=!selectedSeats.size;$("reserveButton").disabled=!selectedSeats.size;updateSelectedFareSummary();
}

function clearSeatHoldTimer(seatNumber){
 const timer=seatHoldTimers.get(String(seatNumber));if(timer)clearTimeout(timer);seatHoldTimers.delete(String(seatNumber));
}
function startSeatHoldTimer(seatNumber,holdUntil){
 clearSeatHoldTimer(seatNumber);
 const expires=holdUntil?new Date(holdUntil).getTime():Date.now()+105000;
 const delay=Math.max(0,expires-Date.now());
 const timer=setTimeout(async()=>{
  if(!selectedSeats.has(seatNumber)||!activeTrip)return;
  const tripId=activeTrip.id;
  try{
   // The server expiry RPC releases only holds whose hold_until has passed.
   const {error}=await supabase.rpc("busnex_expire_trip_seat_holds",{p_trip_id:tripId});
   if(error)throw error;
   await loadSeats({expireHolds:false});
   if(!selectedSeats.has(seatNumber)){
    clearSeatHoldTimer(seatNumber);
    message("actionMessage","Seat "+seatNumber+"-এর ১০৫ সেকেন্ড Hold শেষ। Seat Release হয়েছে।","ok");
   }else{
    const row=seatRows.find(x=>String(x.seat_number)===String(seatNumber));
    if(row?.hold_until)startSeatHoldTimer(seatNumber,row.hold_until);
    else startSeatHoldTimer(seatNumber,new Date(Date.now()+5000).toISOString());
   }
  }catch(e){
   console.warn("Seat hold expiry failed; retrying:",e);
   if(selectedSeats.has(seatNumber)&&activeTrip?.id===tripId)
    startSeatHoldTimer(seatNumber,new Date(Date.now()+5000).toISOString());
  }
 },delay);
 seatHoldTimers.set(String(seatNumber),timer);
}
function startSeatHoldPolling(){
 if(holdPollTimer)clearInterval(holdPollTimer);
 let lastExpirySweep=0;
 let pollCycle=0;
 holdPollTimer=setInterval(async()=>{
  if(document.hidden||holdPollBusy||!activeTrip)return;
  holdPollBusy=true;
  pollCycle++;
  try{
   const now=Date.now();
   if(now-lastExpirySweep>=60000){
    const {error}=await supabase.rpc("busnex_expire_trip_seat_holds",{p_trip_id:activeTrip.id});
    if(error)throw error;
    lastExpirySweep=now;
   }
   // Ticket passenger details are heavier than seat-state reads. Keep them fresh
   // every third poll; seat availability itself still refreshes on every cycle.
   await loadSeats({refreshAccess:false,refreshLayout:false,refreshTicketDetails:pollCycle%3===0,expireHolds:false});
  }catch(e){console.warn("Seat availability refresh failed:",e);}
  finally{holdPollBusy=false;}
 },20000);
}
let holdReleaseAccessToken=null;
supabase.auth.onAuthStateChange((_event,session)=>{
 holdReleaseAccessToken=session?.access_token||null;
});
window.addEventListener("pagehide",()=>{
 if(!activeTrip||!holdReleaseAccessToken)return;
 fetch(SUPABASE_URL+"/rest/v1/rpc/busnex_release_own_trip_seat_holds",{
  method:"POST",keepalive:true,
  headers:{"Content-Type":"application/json","apikey":SUPABASE_PUBLISHABLE_KEY,"Authorization":"Bearer "+holdReleaseAccessToken},
  body:JSON.stringify({p_trip_id:activeTrip.id})
 }).catch(error=>console.warn("Page-exit trip hold release failed:",error));
});
async function toggleSeat(seat,button) {
  const n=seat.seat_number;
  if(pendingSeatHolds.has(n))return;
  if(selectedSeats.has(n)){
    pendingSeatHolds.add(n);if(button)button.disabled=true;
    try{
      const {data,error}=await supabase.rpc("busnex_release_own_seat_hold",{p_trip_id:activeTrip.id,p_seat_number:String(n)});
      if(error)throw error;
      if(data!==true){
        await loadSeats();
        if(selectedSeats.has(n))throw new Error("Server Hold Release নিশ্চিত করেনি। আবার চেষ্টা করুন।");
      }else{
        selectedSeats.delete(n);
        clearSeatHoldTimer(n);
        seat.status="available";seat.held_by=null;seat.hold_until=null;
      }
      message("actionMessage","Seat "+n+" Hold ছেড়ে দেওয়া হয়েছে।","ok");
    }catch(e){message("actionMessage","Seat Hold ছাড়ানো যায়নি: "+e.message,"error");}
    finally{pendingSeatHolds.delete(n);renderSeats();updateTripDock();}
    return;
  }
  if(selectedSeats.size+pendingSeatHolds.size>=8){message("actionMessage","একবারে সর্বোচ্চ ৮টি Seat নির্বাচন করা যাবে।","error");return;}
  if(!confirmPreviousDayTripSeatAction())return;
  pendingSeatHolds.add(n);if(button){button.disabled=true;button.classList.add("pending");}
  message("actionMessage","Seat "+n+" Hold করা হচ্ছে...","");
  try{
    const {data,error}=await supabase.rpc("busnex_hold_seat",{p_trip_id:activeTrip.id,p_seat_number:n,p_confirm_past_date:pastDateTripConfirmed});
    if(error)throw error;
    selectedSeats.add(n);seat.status="held";seat.held_by=profile.id;seat.hold_until=data?.hold_until||new Date(Date.now()+105000).toISOString();
    startSeatHoldTimer(n,seat.hold_until);
message("actionMessage","","");
  }catch(e){message("actionMessage","Seat Hold হয়নি: "+e.message,"error");await loadSeats();}
  finally{pendingSeatHolds.delete(n);renderSeats();updateTripDock();}
}
let reservationCutoffAt=null;
let reservationCutoffTimer=null;
function getFirstBoardingCutoff(){
 const first=activeStops.filter(x=>["boarding","both"].includes(x.stop_type)&&x.scheduled_time)
   .sort((a,b)=>Number(a.stop_order)-Number(b.stop_order))[0];
 if(!first||!activeTrip)return null;
 const dep=new Date(activeTrip.departure_time);
 if(!Number.isFinite(dep.getTime()))return null;
 const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(dep);
 const part=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 const clock=String(first.scheduled_time).slice(0,5).split(":").map(Number);
 let localDate=Date.UTC(Number(part.year),Number(part.month)-1,Number(part.day),clock[0],clock[1]||0,0);
 const departureClock=Number(part.hour)*60+Number(part.minute);
 if(clock[0]*60+(clock[1]||0)<departureClock)localDate+=86400000;
 return new Date(localDate+3600000-21600000);
}
function updateBookingModeUI(){
 const canReserve=reservationPermissions.size>0&&activeTrip?.is_active!==false&&reservationCutoffAt instanceof Date&&Date.now()<reservationCutoffAt.getTime();
 const switcher=$("bookingModeSwitch");
 switcher.classList.remove("hidden");
 switcher.style.setProperty("display","grid","important");
 switcher.style.setProperty("visibility","visible","important");
 switcher.style.setProperty("opacity","1","important");
 const soldTab=switcher.querySelector('[data-booking-mode="sold"]');
 const reserveTab=switcher.querySelector('[data-booking-mode="reserve"]');
 soldTab.disabled=activeTrip?.is_active===false;
 reserveTab.disabled=!canReserve;
 reserveTab.title=canReserve?"Reservation mode খুলুন":"Reservation সময় শেষ অথবা এই Counter-এর Permission নেই";
 $("sellButton").classList.toggle("hidden",bookingMode!=="sold");
 $("reserveButton").classList.toggle("hidden",bookingMode!=="reserve"||!canReserve);
 $("reservationBox").classList.toggle("hidden",bookingMode!=="reserve"||!canReserve);
 $("passengerFormTitle").textContent=bookingMode==="reserve"?"Reservation Details · যাত্রীর তথ্য ও Valid Till":"Ticket Sold Details · যাত্রীর তথ্য";
 switcher.querySelectorAll("[data-booking-mode]").forEach(button=>{
  const active=button.dataset.bookingMode===bookingMode;
  button.classList.toggle("active",active);button.setAttribute("aria-pressed",String(active));
 });
}
function setBookingMode(mode){
 bookingMode=mode==="reserve"?"reserve":"sold";
 updateBookingModeUI();
 if(bookingMode==="reserve"){
  if(!reservationPermissions.size){
   message("actionMessage","এই Trip/Counter-এ Reservation Permission দেওয়া নেই। Manager-এর কাছ থেকে Reservation Permission চালু করান।","error");
   return;
  }
  if(activeTrip?.is_active===false){
   message("actionMessage","এই Bus BUS OFF / OMIT করা আছে। নতুন Reservation বন্ধ।","error");
   return;
  }
  if(!(reservationCutoffAt instanceof Date)||Date.now()>=reservationCutoffAt.getTime()){
   message("actionMessage","Reservation-এর সময় শেষ। এখন শুধু Ticket Sell করা যাবে।","error");
   return;
  }
message("actionMessage","","");
 }else{
message("actionMessage","","");
 }
}
function setReservationAvailability(){
 const allowed=!!reservationPermissions.size&&activeTrip?.is_active!==false&&reservationCutoffAt instanceof Date&&Date.now()<reservationCutoffAt.getTime();
 if(!allowed&&bookingMode==="reserve")bookingMode="sold";
 updateBookingModeUI();
 if(reservationCutoffTimer)clearTimeout(reservationCutoffTimer);
 if(allowed){
  const delay=Math.max(0,reservationCutoffAt.getTime()-Date.now()+50);
  reservationCutoffTimer=setTimeout(()=>setReservationAvailability(),delay);
 }
}
function dhakaDateParts(date){
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);
 return Object.fromEntries(parts.map(x=>[x.type,x.value]));
}
function dhakaDateValue(date){const p=dhakaDateParts(date);return p.year+"-"+p.month+"-"+p.day;}
function dhakaDateStart(value){
 const [y,m,d]=value.split("-").map(Number);
 return new Date(Date.UTC(y,m-1,d)-21600000);
}
function dhakaDateTimeValue(date){
 const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date);
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute;
}
function buildReservationTimeOptions(){
 if(!activeTrip||!reservationCutoffAt)return;
 const dateInput=$("reservationDate"),timeInput=$("reservationTill"),selectedDate=dateInput.value;
 timeInput.innerHTML="";
 const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="Valid Till সময় নির্বাচন করুন";timeInput.append(placeholder);
 if(!selectedDate){timeInput.disabled=true;return;}
 const start=dhakaDateStart(selectedDate),selectedEnd=start.getTime()+24*60*60*1000,now=Date.now();
 const first=Math.max(start.getTime(),Math.ceil(now/900000)*900000);
 const cutoff=reservationCutoffAt.getTime(),last=Math.min(cutoff,selectedEnd-1),options=[];
 for(let t=first;t<=last;t+=900000){
  const d=new Date(t),value=dhakaDateTimeValue(d),option=document.createElement("option");
  option.value=value;option.textContent=d.toLocaleTimeString("en-US",{timeZone:"Asia/Dhaka",hour:"2-digit",minute:"2-digit",hour12:true});
  timeInput.append(option);options.push(value);
 }
 const cutoffDate=dhakaDateValue(reservationCutoffAt),cutoffValue=dhakaDateTimeValue(reservationCutoffAt);
 if(selectedDate===cutoffDate&&!options.includes(cutoffValue)&&cutoff>now){
  const option=document.createElement("option");option.value=cutoffValue;option.textContent=reservationCutoffAt.toLocaleTimeString("en-US",{timeZone:"Asia/Dhaka",hour:"2-digit",minute:"2-digit",hour12:true})+" (সর্বশেষ সময়)";timeInput.append(option);options.push(cutoffValue);
 }
 const suggested=options.find(v=>new Date(v+"+06:00").getTime()>=now+30*60000)||options[0]||"";
 timeInput.value=suggested;timeInput.disabled=!options.length;
}
function setDefaultReservationTill(){
 if(!activeTrip)return;
 reservationCutoffAt=getFirstBoardingCutoff();
 const dateInput=$("reservationDate"),timeInput=$("reservationTill");
 if(!reservationCutoffAt){
  dateInput.value="";dateInput.disabled=true;dateInput.removeAttribute("min");dateInput.removeAttribute("max");
  timeInput.innerHTML='<option value="">Valid Till পাওয়া যায়নি</option>';timeInput.disabled=true;setReservationAvailability();return;
 }
 const today=dhakaDateValue(new Date()),lastDate=dhakaDateValue(reservationCutoffAt);
 dateInput.min=today;dateInput.max=lastDate;dateInput.disabled=Date.now()>=reservationCutoffAt.getTime();
 const oldDate=dateInput.value;
 dateInput.value=oldDate>=today&&oldDate<=lastDate?oldDate:(today<=lastDate?today:lastDate);
 buildReservationTimeOptions();setReservationAvailability();
}
$("reservationDate").addEventListener("change",buildReservationTimeOptions);
$("boardingStop").addEventListener("change",setDefaultReservationTill);
$("reservationType").addEventListener("change",setDefaultReservationTill);
async function lookupPassengerNameByPhone() {
  const phone=cleanText($("passengerPhone").value);
  if(!phone||!profile?.company_id||cleanText($("passengerName").value))return;
  const digits=phone.replace(/\D/g,"");
  if(digits.length<10)return;
  const local=digits.startsWith("00880")?digits.slice(5):digits.startsWith("880")?digits.slice(3):digits.startsWith("0")?digits.slice(1):digits;
  const variants=[...new Set([phone,digits,local,"0"+local,"880"+local,"+880"+local,"00880"+local])];
  $("passengerName").placeholder="নম্বরের আগের যাত্রীর নাম খোঁজা হচ্ছে...";
  try {
    const {data,error}=await supabase.from("tickets")
      .select("passenger_name,passenger_phone,created_at,trip:trips!inner(company_id)")
      .eq("trip.company_id",profile.company_id)
      .in("passenger_phone",variants)
      .eq("status","sold")
      .not("passenger_name","is",null)
      .order("created_at",{ascending:false})
      .limit(1);
    if(error)throw error;
    const found=data?.[0]?.passenger_name;
    if(found&&!cleanText($("passengerName").value)){
      $("passengerName").value=found;
      $("passengerName").title="এই নম্বরের আগের টিকিট থেকে নাম স্বয়ংক্রিয়ভাবে নেওয়া হয়েছে।";
    } else if(!found) {
      $("passengerName").placeholder="যাত্রীর নাম লিখুন";
    }
  } catch(error) {
    console.warn("Passenger name lookup failed:",error);
    $("passengerName").placeholder="যাত্রীর নাম লিখুন";
  }
}
$("passengerPhone").addEventListener("blur",lookupPassengerNameByPhone);

function getPassenger(allowOptionalFields=false) {
  const name=cleanText($("passengerName").value),phone=cleanText($("passengerPhone").value),gender=$("passengerGender").value;
  const boarding=$("boardingStop").value,dropping=$("droppingStop").value;
  if(!allowOptionalFields&&(!name||!phone||!gender||!boarding||!dropping))throw new Error("Passenger Name, Phone, Gender, Boarding ও Dropping পূরণ করুন।");
  if(boarding&&dropping){
    const b=activeStops.find(x=>x.id===boarding),d=activeStops.find(x=>x.id===dropping);
    if(!b||!d||b.stop_order>=d.stop_order)throw new Error("Boarding Stop অবশ্যই Dropping Stop-এর আগে হতে হবে।");
  }
  return {name,phone,gender,boarding,dropping};
}
async function loadSaleCounters(){
 const role=profile?.role,wrap=$("saleCounterWrap"),select=$("saleCounter");
 saleCounters=[];selectedSaleCounter="";
 if(!["super_admin","company_manager","nb_sub_manager","dhaka_sub_manager"].includes(role)){wrap.classList.add("hidden");return;}
 let q=supabase.from("counters").select("id,name,region").eq("company_id",activeTrip?.company_id||profile.company_id).eq("is_active",true).order("name");
 if(role==="nb_sub_manager")q=q.eq("region","NB");
 if(role==="dhaka_sub_manager")q=q.eq("region","DHAKA");
 const {data,error}=await q;
 if(error){console.warn("SALE COUNTERS:",error.message);wrap.classList.add("hidden");return;}
 saleCounters=data||[];
 select.innerHTML='<option value="">নিজের বিক্রির নিয়মে</option>';
 saleCounters.forEach(c=>{const o=document.createElement("option");o.value=c.id;o.textContent=c.name;select.append(o);});
 const preferredName=role==="company_manager"?"HEAD OFFICE":role==="super_admin"?"BUSNEX ADMIN":role==="nb_sub_manager"?"COMPANY EMPLOYEE - NB":"COMPANY EMPLOYEE - DHAKA";
 const preferred=saleCounters.find(c=>c.name.toUpperCase()===preferredName);
 selectedSaleCounter=preferred?.id||"";
 select.value=selectedSaleCounter;wrap.classList.toggle("hidden",!saleCounters.length);
 select.onchange=()=>{selectedSaleCounter=select.value;};
}
async function sellSelected() {
  if(activeTrip?.is_active===false){message("actionMessage","এই Bus BUS OFF / OMIT করা আছে। Ticket বিক্রি বন্ধ।","error");return;}
  if(!selectedSeats.size)return;let passenger;
  try{await lookupPassengerNameByPhone();passenger=getPassenger(true);}catch(e){message("actionMessage",e.message,"error");return;}
  if(!confirm("Seat "+[...selectedSeats].join(", ")+"-এর Ticket বিক্রি করবেন?"))return;
  $("sellButton").disabled=true;
  try{
    const seats=[...selectedSeats];
    const discount=Number($("discountAmount").value||0);
    if(!Number.isFinite(discount)||discount<0||discount>Number(activeTrip.ticket_price)) throw new Error("Discount সঠিকভাবে দিন। Fare-এর বেশি Discount দেওয়া যাবে না।");
    const discounts=seats.map(()=>discount);
    const saleRpc=["super_admin","company_manager","nb_sub_manager","dhaka_sub_manager"].includes(profile.role)?"busnex_sell_tickets_batch_with_counter":"busnex_sell_tickets_batch_with_discount";
    const saleArgs={p_trip_id:activeTrip.id,p_seat_numbers:seats,p_discount_amounts:discounts,
      p_passenger_name:passenger.name||null,p_passenger_phone:passenger.phone||null,
      p_boarding_stop_id:passenger.boarding||null,p_dropping_stop_id:passenger.dropping||null,
      p_passenger_gender:passenger.gender||null,p_confirm_past_date:pastDateTripConfirmed};
    if(saleRpc==="busnex_sell_tickets_batch_with_counter")saleArgs.p_target_counter_id=selectedSaleCounter||null;
    const {data,error}=await supabase.rpc(saleRpc,saleArgs);
    if(error)throw error;
    if(!Array.isArray(data)||data.length!==seats.length)throw new Error("Ticket sale result সম্পূর্ণ পাওয়া যায়নি।");
    selectedSeats.forEach(clearSeatHoldTimer);selectedSeats.clear();message("actionMessage",seats.length+"টি Ticket সফলভাবে বিক্রি হয়েছে।","ok");
    $("passengerName").value="";$("passengerPhone").value="";
    if($("saleCounter"))$("saleCounter").value="";selectedSaleCounter="";
    await loadSeats();
  }catch(e){message("actionMessage","Ticket বিক্রি হয়নি: "+e.message,"error");await loadSeats();}
  finally{renderSeats();}
}
async function reserveSelected() {
  if(bookingMode!=="reserve"){message("actionMessage","আগে উপরের RESERVATION নির্বাচন করুন।","error");return;}
  if(!reservationPermissions.size){message("actionMessage","এই Trip/Counter-এ Reservation Permission দেওয়া নেই। Manager-এর কাছ থেকে permission চালু করুন।","error");return;}
  if(activeTrip?.is_active===false){message("actionMessage","এই Bus BUS OFF / OMIT করা আছে। নতুন Reservation বন্ধ।","error");return;}
  if(!selectedSeats.size)return;let passenger;
  try{await lookupPassengerNameByPhone();passenger=getPassenger();}catch(e){message("actionMessage",e.message,"error");return;}
  const validTill=$("reservationTill").value;
  reservationCutoffAt=getFirstBoardingCutoff();
  if(!reservationCutoffAt||Date.now()>=reservationCutoffAt.getTime()){setReservationAvailability();message("actionMessage","বাসের প্রথম ছাড়ার সময়ের ১ ঘণ্টা পার হয়েছে। এখন শুধু Ticket Sell করা যাবে।","error");return;}
  if(!validTill||new Date(validTill)<=new Date()){message("actionMessage","Reservation Valid Till ভবিষ্যতের সময় দিন।","error");return;}
  if(new Date(validTill)>reservationCutoffAt){message("actionMessage","Valid Till প্রথম ছাড়ার সময়ের ১ ঘণ্টার পরে দেওয়া যাবে না।","error");return;}
  const type=$("reservationType").value;
  if(!reservationPermissions.has(type)){message("actionMessage","এই Counter-এর এই ধরনের Reservation Permission নেই।","error");return;}
  const targetCounter=profile.role==="counter_operator"?profile.counter_id:selectedReservationCounter;
  if(!targetCounter){message("actionMessage","Reservation-এর জন্য অনুমোদিত Counter নির্বাচন করুন।","error");return;}
  if(!confirm("Seat "+[...selectedSeats].join(", ")+" Reservation করবেন?"))return;
  $("reserveButton").disabled=true;
  try{
    const {data,error}=await supabase.rpc("busnex_create_reservation",{
      p_trip_id:activeTrip.id,p_reservation_type:type,p_seat_numbers:[...selectedSeats],
      p_passenger_name:passenger.name,p_passenger_phone:passenger.phone,p_passenger_gender:passenger.gender,
      p_boarding_stop_id:passenger.boarding,p_dropping_stop_id:passenger.dropping,
      p_valid_till:new Date(validTill).toISOString(),p_counter_id:targetCounter
    });
    if(error)throw error;
selectedSeats.forEach(clearSeatHoldTimer);selectedSeats.clear();message("actionMessage","","");
    $("passengerName").value="";$("passengerPhone").value="";
    await loadSeats();
  }catch(e){message("actionMessage","Reservation হয়নি: "+e.message,"error");await loadSeats();}
  finally{renderSeats();}
}



async function releaseSelectedHolds() {
 if(!activeTrip)return true;
 while(pendingSeatHolds.size)await new Promise(resolve=>setTimeout(resolve,50));
 const tripId=activeTrip.id;
 try{
  // One server-side operation releases every hold owned by this signed-in user on this trip.
  const {error}=await supabase.rpc("busnex_release_own_trip_seat_holds",{p_trip_id:tripId});
  if(error)throw error;
  await loadSeats();
  const stillOwned=seatRows.filter(row=>
   String(row.status||"").toLowerCase()==="held"&&
   row.held_by===profile?.id&&
   row.reservation_id==null
  );
  if(stillOwned.length){
   message("actionMessage","আপনার "+stillOwned.length+"টি Seat Hold এখনো Server-এ আছে। আবার চেষ্টা করুন।","error");
   return false;
  }
  seatHoldTimers.forEach(timer=>clearTimeout(timer));
  seatHoldTimers.clear();
  selectedSeats.clear();
  renderSeats();updateTripDock();
  return true;
 }catch(e){
  console.warn("Could not release own trip holds",e);
  message("actionMessage","Hold Release হয়নি: "+(e?.message||"Server response পাওয়া যায়নি"),"error");
  return false;
 }
}

async function loadReservationAccess(){
 const previousCounter=selectedReservationCounter;reservationPermissions=new Set();reservationCounters=[];selectedReservationCounter=previousCounter;
 try{
  const role=profile.role;
  const reservationCompanyId=role==="super_admin"?activeTrip?.company_id:profile.company_id;
  if(role!=="counter_operator"&&!reservationCompanyId)throw new Error("Reservation-এর জন্য Company নির্বাচন করা নেই।");
  const [pr,cr]=await Promise.all([supabase.rpc("busnex_get_reservation_permissions",{p_company_id:reservationCompanyId}),role==="counter_operator"?Promise.resolve({data:[],error:null}):supabase.rpc("busnex_get_reservation_booking_counters",{p_company_id:reservationCompanyId})]);
  if(pr.error)throw pr.error;const permissions=pr.data||[];
  const sel=$("reservationCounter");
  if(role==="counter_operator"){
   const ownPermissions=permissions.filter(x=>x.counter_id===profile.counter_id);
   ownPermissions.forEach(x=>reservationPermissions.add(x.reservation_type));
   selectedReservationCounter=reservationPermissions.size?profile.counter_id:"";
   sel.innerHTML="";
   if(selectedReservationCounter){
    const {data:assignedCounter,error:counterError}=await supabase.from("counters").select("name").eq("id",profile.counter_id).eq("company_id",profile.company_id).maybeSingle();
    if(counterError)throw counterError;
    const option=document.createElement("option");option.value=profile.counter_id;option.textContent=assignedCounter?.name||"আমার নির্ধারিত Counter";option.selected=true;sel.append(option);
   }
   sel.disabled=true;
   $("reservationCounterWrap").classList.toggle("hidden",!selectedReservationCounter);
  }else{
   if(cr.error)throw cr.error;
   reservationCounters=cr.data||[];
   sel.innerHTML="";
   const first=document.createElement("option");first.value="";first.textContent="Counter নির্বাচন করুন";sel.append(first);
   const fixedSystemRole=role==="company_manager"||role==="super_admin";
   reservationCounters.forEach(c=>{const o=document.createElement("option");o.value=c.counter_id;o.textContent=String(c.counter_name).toUpperCase()==="BUSNEX ADMIN"?"SUPER ADMIN":c.counter_name;sel.append(o);});
   const permittedCounterIds=new Set(permissions.map(x=>x.counter_id));
   const preferredName=role==="company_manager"?"HEAD OFFICE":role==="super_admin"?"BUSNEX ADMIN":role==="nb_sub_manager"?"COMPANY EMPLOYEE - NB":role==="dhaka_sub_manager"?"COMPANY EMPLOYEE - DHAKA":"";
   const preferredCounter=reservationCounters.find(c=>String(c.counter_name).toUpperCase()===preferredName);
   const fallbackCounter=reservationCounters.find(c=>c.counter_id===previousCounter&&permittedCounterIds.has(c.counter_id))||reservationCounters.find(c=>permittedCounterIds.has(c.counter_id))||reservationCounters.find(c=>c.counter_id===previousCounter)||reservationCounters[0];
   selectedReservationCounter=preferredCounter?.counter_id||(fixedSystemRole?"":fallbackCounter?.counter_id||"");
   sel.value=selectedReservationCounter;
   sel.disabled=fixedSystemRole;
   if(fixedSystemRole&&selectedReservationCounter){
    reservationPermissions.add("standard");reservationPermissions.add("vip");
   }else{
    permissions.filter(x=>x.counter_id===selectedReservationCounter).forEach(x=>reservationPermissions.add(x.reservation_type));
   }
   $("reservationCounterWrap").classList.toggle("hidden",!reservationCounters.length);
  }
  const box=$("reservationBox"),button=$("reserveButton"),type=$("reservationType"),allowed=[...reservationPermissions];
  if(!allowed.length)bookingMode="sold";
  updateBookingModeUI();
  if(allowed.length){type.innerHTML="";allowed.forEach(v=>{const o=document.createElement("option");o.value=v;o.textContent=v==="vip"?"VIP Reservation":"Standard Reservation";type.append(o);});}
  setDefaultReservationTill();
 }catch(e){reservationPermissions.clear();bookingMode="sold";updateBookingModeUI();message("actionMessage","Reservation Permission যাচাই হয়নি: "+e.message,"error");}
}
async function loadTickets() {
  selectedCancelIds.clear();$("cancelTicketsButton").disabled=true;$("cancelTicketsButton").textContent="Selected Ticket Cancel";
  $("ticketList").innerHTML='<div class="empty">বিক্রি হওয়া Ticket লোড হচ্ছে...</div>';
  message("ticketMessage","");
  if(profile?.role==="counter_operator"&&String(profile?.id_type||"").toUpperCase()==="AGENT")await refreshAgentFullInfoAccess();
  let ticketQuery=supabase.from("tickets").select("id,seat_number,passenger_name,passenger_phone,ticket_price,discount_amount,paid_price,created_at,status,counter_id").eq("trip_id",activeTrip.id).eq("status","sold").order("created_at",{ascending:false}).limit(200);
  if(profile.role==="counter_operator"&&String(profile.id_type||"").toUpperCase()==="AGENT"&&!agentFullInfoShared)ticketQuery=ticketQuery.eq("counter_id",profile.counter_id);
  const {data,error}=await ticketQuery;
  if(error){$("ticketList").innerHTML="";message("ticketMessage","Ticket list লোড হয়নি: "+error.message,"error");return;}
  const rows=data||[];
  if(!rows.length){$("ticketList").innerHTML='<div class="empty">এই Counter-এর কোনো Active Sold Ticket নেই।</div>';message("ticketMessage","Counter-এর sold ticket দেখানো হচ্ছে।");return;}
  $("ticketList").innerHTML="";
  rows.forEach(t=>{
    const row=document.createElement("div");row.className="ticket-row";
    const check=document.createElement("input");check.type="checkbox";check.value=t.id;
    const isAgentForeignTicket=profile.role==="counter_operator"&&String(profile.id_type||"").toUpperCase()==="AGENT"&&t.counter_id!==profile.counter_id;
    check.disabled=isAgentForeignTicket;
    if(isAgentForeignTicket)check.title="শুধু নিজের Counter-এর Ticket Cancel করা যাবে।";
    check.addEventListener("change",()=>{
      if(check.checked){if(selectedCancelIds.size>=8){check.checked=false;message("ticketMessage","একবারে সর্বোচ্চ ৮টি Ticket Cancel করা যাবে।","error");return;}selectedCancelIds.add(t.id);}
      else selectedCancelIds.delete(t.id);
      $("cancelTicketsButton").disabled=!selectedCancelIds.size;
      $("cancelTicketsButton").textContent="Selected Ticket Cancel ("+selectedCancelIds.size+")";
    });
    const info=document.createElement("span");info.textContent="Seat "+t.seat_number+" · "+(t.passenger_name||"Passenger")+" · ৳"+(t.paid_price??t.ticket_price);
    const printButton=document.createElement("button");printButton.type="button";printButton.className="secondary ticket-print";printButton.textContent="View / Print";
    printButton.addEventListener("click",()=>printTicket(t));
    row.append(check,info,printButton);$("ticketList").append(row);
  });
  message("ticketMessage",rows.length+"টি Active Ticket পাওয়া গেছে। Cancel permission server যাচাই করবে।","ok");
}

function showModal(title,body){$("detailModalTitle").textContent=title;$("detailModalBody").innerHTML=body;$("detailModal").classList.remove("hidden");}
function closeModal(){$("detailModal").classList.add("hidden");}
async function loadTicketSeller(ticketId){
 const {data,error}=await supabase.rpc("busnex_get_ticket_seller",{p_ticket_id:ticketId});
 if(error)throw error;
 return Array.isArray(data)?(data[0]||{}):(data||{});
}
function saleGroupKey(ticket){
 return [ticket.created_at||"",ticket.counter_id||"",ticket.passenger_name||"",ticket.passenger_phone||""].join("|");
}
async function showSeatDetails(seat){
 const seatKey=String(seat.seat_number).trim().toUpperCase();
 if(profile?.role==="counter_operator"&&String(profile?.id_type||"").toUpperCase()==="AGENT"&&seatCounterByNumber.get(seatKey)!==profile.counter_id){closeModal();return;}
 const status=seat.reservation_id?"reserved":String(seat.status||"").toLowerCase();showModal("Seat "+seat.seat_number,'<div class="empty">বিক্রির তথ্য লোড হচ্ছে...</div>');
 try{
  if(["sold","male_sold","female_sold","sold_male","sold_female"].includes(status)){
   let current=soldTicketRows.find(x=>String(x.seat_number)===String(seat.seat_number));
   if(!current){
    const {data,error}=await supabase.from("tickets").select("id,seat_number,passenger_name,passenger_phone,passenger_gender,ticket_price,discount_amount,paid_price,created_at,counter_id,sold_by,status").eq("trip_id",activeTrip.id).eq("seat_number",seat.seat_number).eq("status","sold").maybeSingle();
    if(error)throw error;current=data;
   }
   if(!current?.id)throw new Error("এই Seat-এর Sold Ticket পাওয়া যায়নি।");
   const group=soldTicketRows.filter(x=>saleGroupKey(x)===saleGroupKey(current));
   const members=group.length?group:[current];
   const seller=await loadTicketSeller(current.id);
   const rows=members.slice().sort((a,b)=>String(a.seat_number).localeCompare(String(b.seat_number),undefined,{numeric:true})).map(x=>'<tr><td><b>'+escapeHtml(x.seat_number)+'</b></td><td>'+escapeHtml(x.passenger_name)+'</td><td>'+escapeHtml(x.passenger_phone)+'</td><td>'+escapeHtml(x.passenger_gender)+'</td><td>৳'+escapeHtml(x.paid_price??x.ticket_price)+'</td></tr>').join("");
   const sellerBlock='<div class="detail-grid"><div><small>বিক্রির Counter</small><strong>'+escapeHtml(seller.counter_name)+'</strong></div><div><small>Counter Mobile</small><strong>'+escapeHtml(seller.counter_mobile_number)+'</strong></div><div><small>Referred By · Confirmed By</small><strong>'+escapeHtml(seller.seller_name)+'</strong></div><div><small>Confirming Role</small><strong>'+escapeHtml(roleName(seller.seller_role||seller.role))+'</strong></div></div>';
   const table='<div class="trip-sheet-seat-list"><small>একই বিক্রিতে Sold Seat · '+members.length+'টি</small><div class="sold-group-table"><table><thead><tr><th>Seat</th><th>Passenger</th><th>Mobile</th><th>Gender</th><th>Paid</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>';
   const soldAt=current.created_at?new Date(current.created_at).toLocaleString("en-GB",{timeZone:"Asia/Dhaka",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:true}):"সময় পাওয়া যায়নি";
   showModal("একই বিক্রির Seat Details",'<p class="hint">নির্বাচিত Seat: '+escapeHtml(seat.seat_number)+'</p>'+sellerBlock+'<div class="detail-grid"><div><small>Ticket Sold At · Bangladesh Time</small><strong>'+escapeHtml(soldAt)+'</strong></div></div>'+table+'<div class="detail-grid"><div><small>Supervisor</small><strong>'+escapeHtml(activeTrip.supervisor_name||activeTrip.supervisor)+'</strong></div><div><small>Supervisor Mobile</small><strong>'+escapeHtml(activeTrip.supervisor_phone)+'</strong></div></div>');
   const printSoldTicket=document.createElement("button");printSoldTicket.type="button";printSoldTicket.className="primary wide";printSoldTicket.style.marginTop="14px";printSoldTicket.textContent="🖨 Preview & Print All "+members.length+" Sold Tickets";printSoldTicket.addEventListener("click",()=>printTickets(members));$("detailModalBody").append(printSoldTicket);
   try{
    const {data:mayCancel,error:permissionError}=await supabase.rpc("busnex_can_cancel_tickets");
    if(permissionError)throw permissionError;
    if(mayCancel===true){
     const cancelButton=document.createElement("button");cancelButton.type="button";cancelButton.className="danger wide";cancelButton.style.marginTop="14px";cancelButton.textContent="✖ Cancel Ticket";
     cancelButton.addEventListener("click",()=>openSeatCancelDialog(members,seat.seat_number));
     $("detailModalBody").append(cancelButton);
    }
   }catch(permissionError){console.warn("Ticket cancellation permission check unavailable:",permissionError);}

  }else if(seat.reservation_id){
   const reservationId=String(seat.reservation_id||"").trim();
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reservationId))throw new Error("এই Seat-এর Reservation ID সঠিক নয়।");
   const {data:rs,error:re}=await supabase.from("ticket_reservation_seats").select("passenger_name,passenger_phone").eq("reservation_id",reservationId).eq("seat_number",seat.seat_number).maybeSingle();if(re)throw re;
   const {data:r,error:rr}=await supabase.from("ticket_reservations").select("reservation_type,status,expires_at,counter_id,reserved_by").eq("id",reservationId).maybeSingle();if(rr)throw rr;
   if(!r)throw new Error("এই Seat-এর Reservation Record পাওয়া যায়নি।");
   let c=null,u=null;
   if(String(profile?.id_type||"").toUpperCase()==="OPERATOR"){
    const {data:contactRows,error:contactError}=await supabase.rpc("busnex_counter_app_reservation_contact",{p_reservation_id:reservationId});
    if(contactError)throw contactError;
    const contact=Array.isArray(contactRows)?contactRows[0]:contactRows;
    if(!contact)throw new Error("Reservation Counter/Manager তথ্য পাওয়া যায়নি।");
    c={name:contact.counter_name};
    u={full_name:contact.reserver_name,login_id:contact.reserver_login_id,mobile_number:contact.reserver_mobile,role:contact.reserver_role};
   }else{
    const [counterResult,userResult]=await Promise.all([
     r.counter_id?supabase.from("counters").select("id,name").eq("id",r.counter_id).maybeSingle():Promise.resolve({data:null,error:null}),
     r.reserved_by?supabase.from("profiles").select("full_name,login_id,mobile_number,role").eq("id",r.reserved_by).maybeSingle():Promise.resolve({data:null,error:null})
    ]);
    if(counterResult.error)throw counterResult.error;if(userResult.error)throw userResult.error;
    c=counterResult.data;u=userResult.data;
   }
   const isManager=u?.role==="company_manager";
   const reservationCounterName=c?.name||"—";
   const reservedByLabel=isManager?"Manager Name":"Reserved By";
   showModal("Seat "+seat.seat_number+" · Reserved",'<div class="detail-grid"><div><small>যাত্রীর নাম</small><strong>'+escapeHtml(rs?.passenger_name||"—")+'</strong></div><div><small>যাত্রীর মোবাইল</small><strong>'+escapeHtml(rs?.passenger_phone||"—")+'</strong></div><div><small>Reservation</small><strong>'+escapeHtml((r?.reservation_type||"—")+' · '+(r?.status||"—"))+'</strong></div><div><small>Reserve করা Counter</small><strong>'+escapeHtml(reservationCounterName)+'</strong></div><div><small>Counter Phone Number</small><strong>'+escapeHtml(u?.mobile_number||"—")+'</strong></div><div><small>'+reservedByLabel+'</small><strong>'+escapeHtml(u?.full_name||"—")+'</strong></div><div><small>Operator / Agent ID</small><strong>'+escapeHtml(u?.login_id||"—")+'</strong></div><div><small>Valid Till</small><strong>'+escapeHtml(r?.expires_at?formatDate(r.expires_at):"—")+'</strong></div></div>');;
  }else if(status==="held"){
    const {data:h,error:he}=await supabase.from("profiles").select("full_name,login_id,counter_id,mobile_number").eq("id",seat.held_by).maybeSingle();if(he)throw he;
const heldCounterId=seat.held_counter_id||h?.counter_id;
     const {data:c,error:ce}=heldCounterId?await supabase.from("counters").select("name").eq("id",heldCounterId).maybeSingle():{data:null,error:null};if(ce)throw ce;
     const heldUntil=seat.hold_until?formatDate(seat.hold_until):"সময় পাওয়া যায়নি";
    showModal("Seat "+seat.seat_number+" · HOLD",'<div class="detail-grid"><div><small>Hold করেছে</small><strong>'+escapeHtml(h?.full_name||h?.login_id||"BUSNEX User")+'</strong></div><div><small>Counter Number / Name</small><strong>'+escapeHtml(c?.name||h?.login_id||"—")+'</strong></div><div><small>Login ID</small><strong>'+escapeHtml(h?.login_id||"—")+'</strong></div><div><small>Counter Mobile</small><strong>'+escapeHtml(h?.mobile_number||"—")+'</strong></div><div><small>Hold Expiry · Bangladesh Time</small><strong>'+escapeHtml(heldUntil)+'</strong></div></div>');
   }else{showModal("Seat "+seat.seat_number+" · "+status.toUpperCase(),'<p>এই Seat বর্তমানে '+escapeHtml(status)+' অবস্থায় আছে।</p>');}
 }catch(e){showModal("Seat "+seat.seat_number,'<p class="message error">তথ্য পাওয়া যায়নি: '+escapeHtml(e.message)+'</p>');}
}
async function openSeatCancelDialog(members,currentSeatNumber){
 const body=$("detailModalBody");body.innerHTML="";
 const hint=document.createElement("p");hint.className="hint";hint.textContent="যে Seat-গুলোর Ticket বাতিল করতে চান সেগুলো নির্বাচন করুন।";body.append(hint);
 const list=document.createElement("div");list.style.cssText="display:grid;gap:9px;margin:12px 0;";
 const selected=new Set();
 members.forEach(item=>{
  const label=document.createElement("label");label.style.cssText="display:flex;align-items:center;gap:10px;padding:12px;border:1px solid #d7e3da;border-radius:10px;background:#f7fbf8;color:#173b2b;font-weight:700;";
  const checkbox=document.createElement("input");checkbox.type="checkbox";checkbox.value=item.id;
  checkbox.checked=members.length===1&&String(item.seat_number)===String(currentSeatNumber);
  if(checkbox.checked)selected.add(item.id);
  const text=document.createElement("span");text.textContent="Seat "+item.seat_number+" · "+(item.passenger_name||"Passenger")+" · ৳"+Number(item.paid_price??item.ticket_price??0).toFixed(2);
  checkbox.addEventListener("change",()=>{if(checkbox.checked)selected.add(item.id);else selected.delete(item.id);count.textContent="নির্বাচিত Seat: "+selected.size;confirmButton.disabled=!selected.size;});
  label.append(checkbox,text);list.append(label);
 });
 const count=document.createElement("p");count.className="hint";count.textContent="নির্বাচিত Seat: "+selected.size;
 const actions=document.createElement("div");actions.className="action-buttons";
 const back=document.createElement("button");back.type="button";back.className="secondary";back.textContent="ফিরে যান";back.addEventListener("click",()=>showSeatDetails(seatRows.find(x=>String(x.seat_number)===String(currentSeatNumber))||{seat_number:currentSeatNumber,status:"sold"}));
 const confirmButton=document.createElement("button");confirmButton.type="button";confirmButton.className="danger";confirmButton.textContent="নির্বাচিত Ticket Cancel";confirmButton.disabled=!selected.size;
 confirmButton.addEventListener("click",async()=>{
  const ids=[...selected];if(!ids.length)return;
  if(!confirm("নির্বাচিত "+ids.length+"টি Seat-এর Ticket Cancel করবেন?"))return;
  confirmButton.disabled=true;confirmButton.textContent="Cancel হচ্ছে...";
  try{
   const {data,error}=await supabase.rpc("busnex_cancel_tickets",{p_ticket_ids:ids});
   if(error)throw error;if(data!==true)throw new Error("Database Ticket Cancel নিশ্চিত করেনি।");
   closeModal();message("actionMessage",ids.length+"টি Ticket সফলভাবে Cancel হয়েছে।","ok");
   await loadSeats();
  }catch(error){message("actionMessage","Ticket Cancel হয়নি: "+error.message,"error");confirmButton.disabled=!selected.size;confirmButton.textContent="নির্বাচিত Ticket Cancel";}
 });
 actions.append(back,confirmButton);body.append(list,count,actions);
}
async function showTripStatus(){
 const counts={available:0,sold:0,reserved:0,held:0,blocked:0};
 seatRows.forEach(s=>{let k=s.reservation_id?"reserved":String(s.status||"unknown").toLowerCase();if(["male_sold","female_sold","sold_male","sold_female"].includes(k))k="sold";if(k in counts)counts[k]++;});
 const t=activeTrip,b=t.bus||{},route=t.route||{};
 const soldSeats=soldTicketRows.slice().sort((a,b)=>String(a.seat_number).localeCompare(String(b.seat_number),undefined,{numeric:true}));
 const details=[["Trip Status",t.status],["Route",(route.starting_point||"—")+" → "+(route.ending_point||"—")],["Journey Date",formatDate(t.departure_time)],["Arrival",formatDate(t.arrival_time)],["Coach",t.coach_number||b.registration_number||b.bus_name],["Ticket Fare","৳"+(t.ticket_price??"—")],["Supervisor",t.supervisor_name||t.supervisor],["Supervisor Mobile",t.supervisor_phone],["Total Seats",seatRows.length],["Available",counts.available],["Sold",counts.sold],["Reserved",counts.reserved],["On Hold",counts.held],["Blocked",counts.blocked]];
 const grid="<div class=\"detail-grid\">"+details.map(([label,value])=>"<div><small>"+escapeHtml(label)+"</small><strong>"+escapeHtml(value)+"</strong></div>").join("")+"</div>";
 const sellerResults=await Promise.all(soldSeats.map(async ticket=>{
  try{const seller=await loadTicketSeller(ticket.id);return [ticket.id,{seller,label:[seller.seller_name,seller.counter_name,seller.counter_mobile_number?"Mobile: "+seller.counter_mobile_number:""].filter(Boolean).join(" · ")||"বিক্রেতার তথ্য পাওয়া যায়নি"}];}
  catch(e){console.warn("Trip status seller lookup failed",ticket.id,e);return [ticket.id,{seller:{},label:"বিক্রেতার তথ্য পাওয়া যায়নি"}];}
 }));
 const sellerById=new Map(sellerResults);
 const rows=soldSeats.map(ticket=>"<tr><td>"+escapeHtml(ticket.seat_number)+"</td><td>"+escapeHtml(ticket.passenger_name)+"</td><td>"+escapeHtml(ticket.passenger_phone)+"</td><td>"+escapeHtml(ticket.passenger_gender)+"</td><td>"+escapeHtml(sellerById.get(ticket.id)?.label)+"</td><td>৳"+escapeHtml(ticket.paid_price??ticket.ticket_price)+"</td></tr>");
 const soldTable='<div class="trip-sheet-seat-list"><small>Sold Ticket Details · '+soldSeats.length+'টি</small><div class="sold-group-table"><table><thead><tr><th>Seat</th><th>Passenger</th><th>Mobile</th><th>Gender</th><th>Seller / Counter / Mobile</th><th>Paid</th></tr></thead><tbody>'+(rows.join("")||'<tr><td colspan="6">কোনো Sold Ticket নেই</td></tr>')+'</tbody></table></div></div>';
 // Same as Main Web: group by selling Counter + User; commission is ৳100 per sold seat.
 const counterSummaryMap=new Map();
 for(const ticket of soldSeats){
  const seller=sellerById.get(ticket.id)?.seller||{};
  const counter=seller.counter_name||"Counter পাওয়া যায়নি";
  const userName=seller.seller_name||"তথ্য পাওয়া যায়নি";
  const key=counter+"\\u0000"+userName;
  if(!counterSummaryMap.has(key))counterSummaryMap.set(key,{counter,userName,seats:[],count:0,discount:0,fare:0,net:0});
  const item=counterSummaryMap.get(key),fare=Number(ticket.ticket_price)||0,discount=Number(ticket.discount_amount)||0,paid=Number(ticket.paid_price);
  item.seats.push(String(ticket.seat_number||"—"));item.count++;item.discount+=discount;item.fare+=fare;
  item.net+=Number.isFinite(paid)&&ticket.paid_price!==null&&ticket.paid_price!==undefined?paid:Math.max(0,fare-discount);
 }
 const counterSummary=[...counterSummaryMap.values()];
 const summaryCommission=counterSummary.reduce((n,x)=>n+x.count*100,0);
 const summaryFare=counterSummary.reduce((n,x)=>n+x.fare,0);
 const summaryDiscount=counterSummary.reduce((n,x)=>n+x.discount,0);
 const summaryCash=counterSummary.reduce((n,x)=>n+x.net-x.count*100,0);
 const money=value=>"৳"+Number(value||0).toLocaleString("en-BD",{minimumFractionDigits:2,maximumFractionDigits:2});
 const counterSummaryRows=counterSummary.map(x=>"<tr><td>"+escapeHtml(x.counter)+"</td><td>"+escapeHtml(x.userName)+"</td><td>"+escapeHtml(x.seats.join(", "))+"</td><td>"+x.count+"</td><td>"+money(x.discount)+"</td><td>"+money(x.fare)+"</td><td>"+money(x.count*100)+"</td><td>"+money(x.net-x.count*100)+"</td></tr>").join("");
 const counterSummaryHtml='<div class="trip-sheet-seat-list"><small>COUNTER-WISE SALES SUMMARY / কাউন্টারভিত্তিক বিক্রির হিসাব</small><div class="sold-group-table"><table class="counter-summary"><thead><tr><th>Counter</th><th>User Name</th><th>Seat Nos</th><th>Sold Seats</th><th>Discount</th><th>Fare</th><th>Commission (৳100/Seat)</th><th>Car Cash / Receive Amount</th></tr></thead><tbody>'+(counterSummaryRows||'<tr><td colspan="8">কোনো বিক্রির তথ্য নেই</td></tr>')+'<tr><th colspan="3">Grand Total</th><th>'+soldSeats.length+'</th><th>'+money(summaryDiscount)+'</th><th>'+money(summaryFare)+'</th><th>'+money(summaryCommission)+'</th><th>'+money(summaryCash)+'</th></tr></tbody></table></div></div>';
 const points=activeStops.map(x=>x.stop_name+" · "+clockLabel(x.scheduled_time)).join(" → ");
 showModal("Trip Sheet · Full Status",grid+soldTable+counterSummaryHtml+'<div class="trip-sheet-seat-list"><small>Boarding / Dropping Stops</small><strong>'+escapeHtml(points||"—")+'</strong></div><div class="detail-grid"><div><small>Supervisor</small><strong>'+escapeHtml(t.supervisor_name||t.supervisor)+'</strong></div><div><small>Supervisor Mobile</small><strong>'+escapeHtml(t.supervisor_phone)+'</strong></div></div>');
}
function escapeHtml(value) {
  return String(value ?? "—").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
}
function clockLabel(value) {
  if(!value)return "—";
  const parts=String(value).slice(0,5).split(":").map(Number),h=parts[0],m=parts[1]||0;
  return (h%12||12)+":"+String(m).padStart(2,"0")+" "+(h>=12?"PM":"AM");
}
async function printTicket(ticketRow) {
  const printWindow=window.open("about:blank","_blank");
  if(!printWindow){message("ticketMessage","Print window blocked হয়েছে। Browser popup allow করে আবার চেষ্টা করুন।","error");return;}
  printWindow.document.write("<p style='font:16px Arial;padding:24px'>Ticket তথ্য লোড হচ্ছে...</p>");
  try {
    const {data,error}=await supabase.rpc("busnex_get_ticket_details",{p_trip_id:activeTrip.id,p_seat_number:ticketRow.seat_number});
    if(error)throw error;
    if(!data?.ticket)throw new Error("Ticket details পাওয়া যায়নি।");
    const ticket={...data.ticket,...ticketRow},trip=data.trip||{};
    const boarding=activeStops.find(x=>x.id===ticket.boarding_stop_id),dropping=activeStops.find(x=>x.id===ticket.dropping_stop_id);
    let footer="BUSNEX THEKE TICKET KATUN GHORE BOSHEI",companyName="";
    if(activeTrip.company_id) {
      const [settingResult,companyResult]=await Promise.all([
        supabase.from("company_ticket_settings").select("footer_text").eq("company_id",activeTrip.company_id).maybeSingle(),
        supabase.from("companies").select("name").eq("id",activeTrip.company_id).maybeSingle()
      ]);
      if(!settingResult.error&&settingResult.data?.footer_text)footer=settingResult.data.footer_text;
      if(!companyResult.error)companyName=companyResult.data?.name||"";
    }
    const rawBoard=boarding?.scheduled_time||"",rawDrop=dropping?.scheduled_time||"";
    let reporting="—";
    if(rawBoard){const p=String(rawBoard).slice(0,5).split(":").map(Number),mins=(p[0]*60+(p[1]||0)-20+1440)%1440;reporting=clockLabel(String(Math.floor(mins/60)).padStart(2,"0")+":"+String(mins%60).padStart(2,"0"));}
    const issued=ticket.created_at?new Date(ticket.created_at).toLocaleString("en-GB",{timeZone:"Asia/Dhaka"}):"—";
    const journey=trip.departure_time?new Date(trip.departure_time).toLocaleString("en-GB",{timeZone:"Asia/Dhaka"}):formatDate(activeTrip.departure_time);
    const pnr=String(ticket.id||"").slice(0,13).toUpperCase(),safe=escapeHtml;
    const doc="<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>BUSNEX Ticket "+safe(pnr)+"</title>"+
      "<style>*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#17251b;margin:0;padding:18px;background:#fff}.ticket{max-width:720px;margin:0 auto;border:1px solid #b9cdbd;border-radius:12px;padding:22px}.brand{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #16834b;padding-bottom:12px}.brand h1{margin:0;color:#16834b;font-size:22px;letter-spacing:1px}.brand small{color:#647568}h2{font-size:16px;margin:16px 0 10px;color:#14532d}.grid{display:grid;grid-template-columns:1fr 1fr;gap:0 18px}.item{padding:9px 0;border-bottom:1px solid #e5ece6;font-size:13px;line-height:1.45}.item b{display:block;color:#687a6c;font-size:11px;margin-bottom:3px}.total{font-size:16px;font-weight:900;color:#14532d}.footer{margin-top:18px;padding:12px;text-align:center;background:#effaf2;border:1px solid #cde7d3;border-radius:8px;color:#14532d;font-weight:800;font-size:12px}.note{text-align:center;color:#7b8c7f;font-size:10px;margin-top:12px}@media print{body{padding:0}.ticket{border:0;border-radius:0;max-width:none}.no-print{display:none!important}}</style></head><body>"+
      "<article class='ticket'><header class='brand'><div><h1>BUSNEX</h1><small>"+safe(companyName)+"</small></div><div style='text-align:right;font-size:12px'><b>PASSENGER TICKET</b><br>PNR: "+safe(pnr)+"</div></header>"+
      "<h2>Passenger Details</h2><div class='grid'><div class='item'><b>Passenger Name</b>"+safe(ticket.passenger_name)+"</div><div class='item'><b>Mobile</b>"+safe(ticket.passenger_phone)+"</div>"+
      "<div class='item'><b>Seat Number</b>"+safe(ticket.seat_number)+"</div><div class='item'><b>Coach</b>"+safe(trip.coach_number||activeTrip.coach_number||"—")+" · "+safe(trip.bus_name||"")+"</div>"+
      "<div class='item'><b>Journey Date / Departure</b>"+safe(journey)+"</div><div class='item'><b>Ticket Issued</b>"+safe(issued)+"</div>"+
      "<div class='item'><b>Boarding Point</b>"+safe(data.boarding_stop_name)+" · "+safe(clockLabel(rawBoard))+"</div><div class='item'><b>Reporting Time</b>"+safe(reporting)+"</div>"+
      "<div class='item'><b>Dropping Point</b>"+safe(data.dropping_stop_name)+" · "+safe(clockLabel(rawDrop))+"</div><div class='item'><b>Gender</b>"+safe(ticket.passenger_gender)+"</div></div>"+
      "<h2>Fare Details</h2><div class='grid'><div class='item'><b>Seat Fare</b>BDT "+safe(Number(ticket.ticket_price||0).toFixed(2))+"</div>"+
      "<div class='item'><b>Discount</b>BDT "+safe(Number(ticket.discount_amount||0).toFixed(2))+"</div>"+
      "<div class='item total'><b>Paid Fare</b>BDT "+safe(Number(ticket.paid_price??ticket.ticket_price??0).toFixed(2))+"</div><div class='item'><b>Ticket Status</b>Sold / Active</div></div>"+
      "<div class='footer'>"+safe(footer)+"</div><div class='note'>BUSNEX BD CONCERN OF TAFSIR · Please arrive before reporting time.</div></article>"+
      "<div class='no-print' style='text-align:center;margin:18px'><button onclick='window.print()' style='padding:12px 22px;background:#16834b;color:#fff;border:0;border-radius:8px;font-weight:bold'>Print Ticket</button></div>"+
      "<script>window.onload=()=>setTimeout(()=>window.print(),250);</script></body></html>";
    printWindow.document.open();printWindow.document.write(doc);printWindow.document.close();
  } catch(error) {
    printWindow.close();message("ticketMessage","Ticket Print লোড হয়নি: "+error.message,"error");
  }
}


async function printTickets(ticketRows) {
  const rows=(Array.isArray(ticketRows)?ticketRows:[ticketRows]).filter(Boolean);
  if(!rows.length){message("ticketMessage","Print করার মতো Sold Ticket নেই।","error");return;}
  const printWindow=window.open("about:blank","_blank");
  if(!printWindow){message("ticketMessage","Print window blocked হয়েছে। Browser popup allow করে আবার চেষ্টা করুন।","error");return;}
  printWindow.document.write("<p style='font:16px Arial;padding:24px'>"+rows.length+"টি Ticket Preview তৈরি হচ্ছে...</p>");
  try {
    let companyName="",footer="BUSNEX THEKE TICKET KATUN GHORE BOSHEI";
    if(activeTrip.company_id){
      const [settingResult,companyResult]=await Promise.all([
        supabase.from("company_ticket_settings").select("footer_text").eq("company_id",activeTrip.company_id).maybeSingle(),
        supabase.from("companies").select("name").eq("id",activeTrip.company_id).maybeSingle()
      ]);
      if(!settingResult.error&&settingResult.data?.footer_text)footer=settingResult.data.footer_text;
      if(!companyResult.error)companyName=companyResult.data?.name||"";
    }
    const pages=[];
    for(const row of rows){
      const {data,error}=await supabase.rpc("busnex_get_ticket_details",{p_trip_id:activeTrip.id,p_seat_number:row.seat_number});
      if(error)throw error;
      if(!data?.ticket)throw new Error("Seat "+row.seat_number+"-এর Ticket details পাওয়া যায়নি।");
      const ticket={...data.ticket,...row},trip=data.trip||{};
      const boarding=activeStops.find(x=>x.id===ticket.boarding_stop_id),dropping=activeStops.find(x=>x.id===ticket.dropping_stop_id);
      const rawBoard=boarding?.scheduled_time||"",rawDrop=dropping?.scheduled_time||"";
      let reporting="—";
      if(rawBoard){const p=String(rawBoard).slice(0,5).split(":").map(Number),mins=(p[0]*60+(p[1]||0)-20+1440)%1440;reporting=clockLabel(String(Math.floor(mins/60)).padStart(2,"0")+":"+String(mins%60).padStart(2,"0"));}
      const issued=ticket.created_at?new Date(ticket.created_at).toLocaleString("en-GB",{timeZone:"Asia/Dhaka"}):"—";
      const journey=trip.departure_time?new Date(trip.departure_time).toLocaleString("en-GB",{timeZone:"Asia/Dhaka"}):formatDate(activeTrip.departure_time);
      const pnr=String(ticket.id||"").slice(0,13).toUpperCase(),safe=escapeHtml;
      pages.push("<article class='ticket'><header class='brand'><div><h1>BUSNEX</h1><small>"+safe(companyName)+"</small></div><div style='text-align:right;font-size:12px'><b>PASSENGER TICKET</b><br>PNR: "+safe(pnr)+"</div></header>"+
        "<h2>Passenger Details</h2><div class='grid'><div class='item'><b>Passenger Name</b>"+safe(ticket.passenger_name)+"</div><div class='item'><b>Mobile</b>"+safe(ticket.passenger_phone)+"</div>"+
        "<div class='item'><b>Seat Number</b>"+safe(ticket.seat_number)+"</div><div class='item'><b>Coach</b>"+safe(trip.coach_number||activeTrip.coach_number||"—")+" · "+safe(trip.bus_name||"")+"</div>"+
        "<div class='item'><b>Journey Date / Departure</b>"+safe(journey)+"</div><div class='item'><b>Ticket Issued</b>"+safe(issued)+"</div>"+
        "<div class='item'><b>Boarding Point</b>"+safe(data.boarding_stop_name)+" · "+safe(clockLabel(rawBoard))+"</div><div class='item'><b>Reporting Time</b>"+safe(reporting)+"</div>"+
        "<div class='item'><b>Dropping Point</b>"+safe(data.dropping_stop_name)+" · "+safe(clockLabel(rawDrop))+"</div><div class='item'><b>Gender</b>"+safe(ticket.passenger_gender)+"</div></div>"+
        "<h2>Fare Details</h2><div class='grid'><div class='item'><b>Seat Fare</b>BDT "+safe(Number(ticket.ticket_price||0).toFixed(2))+"</div>"+
        "<div class='item'><b>Discount</b>BDT "+safe(Number(ticket.discount_amount||0).toFixed(2))+"</div>"+
        "<div class='item total'><b>Paid Fare</b>BDT "+safe(Number(ticket.paid_price??ticket.ticket_price??0).toFixed(2))+"</div><div class='item'><b>Ticket Status</b>Sold / Active</div></div>"+
        "<div class='footer'>"+safe(footer)+"</div><div class='note'>BUSNEX BD CONCERN OF TAFSIR · Please arrive before reporting time.</div></article>");
    }
    const doc="<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>BUSNEX · "+rows.length+" Tickets</title>"+
      "<style>*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#17251b;margin:0;padding:18px;background:#fff}.ticket{max-width:720px;margin:0 auto 18px;border:1px solid #b9cdbd;border-radius:12px;padding:22px;page-break-after:always;break-after:page}.ticket:last-of-type{page-break-after:auto;break-after:auto}.brand{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #16834b;padding-bottom:12px}.brand h1{margin:0;color:#16834b;font-size:22px;letter-spacing:1px}.brand small{color:#647568}h2{font-size:16px;margin:16px 0 10px;color:#14532d}.grid{display:grid;grid-template-columns:1fr 1fr;gap:0 18px}.item{padding:9px 0;border-bottom:1px solid #e5ece6;font-size:13px;line-height:1.45}.item b{display:block;color:#687a6c;font-size:11px;margin-bottom:3px}.total{font-size:16px;font-weight:900;color:#14532d}.footer{margin-top:18px;padding:12px;text-align:center;background:#effaf2;border:1px solid #cde7d3;border-radius:8px;color:#14532d;font-weight:800;font-size:12px}.note{text-align:center;color:#7b8c7f;font-size:10px;margin-top:12px}.no-print{max-width:720px;margin:18px auto;text-align:center}@media print{body{padding:0}.ticket{border:0;border-radius:0;max-width:none;margin:0;padding:12px;min-height:0}.no-print{display:none!important}}</style></head><body>"+
      pages.join("")+"<div class='no-print'><button onclick='window.print()' style='padding:12px 22px;background:#16834b;color:#fff;border:0;border-radius:8px;font-weight:bold'>Print All "+rows.length+" Tickets</button></div></body></html>";
    printWindow.document.open();printWindow.document.write(doc);printWindow.document.close();
  }catch(error){printWindow.close();message("ticketMessage","Ticket Preview লোড হয়নি: "+error.message,"error");}
}

async function cancelSelectedTickets() {
  const ids=[...selectedCancelIds];if(!ids.length)return;
  if(!confirm("নির্বাচিত "+ids.length+"টি Ticket Cancel করবেন?"))return;
  $("cancelTicketsButton").disabled=true;
  try{
    const {data,error}=await supabase.rpc("busnex_cancel_tickets",{p_ticket_ids:ids});
    if(error)throw error;if(data!==true)throw new Error("Database Ticket Cancel নিশ্চিত করেনি।");
    message("ticketMessage",ids.length+"টি Ticket Cancel হয়েছে।","ok");
    selectedCancelIds.clear();await Promise.all([loadTickets(),loadSeats()]);
  }catch(e){message("ticketMessage","Ticket Cancel হয়নি: "+e.message,"error");}
  finally{$("cancelTicketsButton").disabled=!selectedCancelIds.size;}
}


$("refreshTrips").addEventListener("click",loadTrips);
$("openWebWorkspace").addEventListener("click",()=>{window.location.href="https://busnex.vercel.app/";});
$("backTrips").addEventListener("click",async()=>{const released=await releaseSelectedHolds();if(!released)return;if(holdPollTimer){clearInterval(holdPollTimer);holdPollTimer=null;}view("homeView");});
$("refreshSeats").addEventListener("click",async()=>{const button=$("refreshSeats");button.disabled=true;button.textContent="Hold Release হচ্ছে…";try{const released=await releaseSelectedHolds();if(!released)throw new Error("এক বা একাধিক Seat Hold এখনো Release হয়নি।");if(activeTrip){const {error}=await supabase.rpc("busnex_release_own_trip_seat_holds",{p_trip_id:activeTrip.id});if(error)throw error;}await loadSeats();message("seatMessage","Seat Inventory আপডেট হয়েছে; আপনার Hold Release করা হয়েছে।","ok");}catch(e){message("seatMessage","Hold Release হয়নি: "+e.message,"error");}finally{button.disabled=false;button.textContent="↻ সিট রিফ্রেশ";}});
$("discountAmount").addEventListener("input",updateSelectedFareSummary);
$("discountAmount").addEventListener("change",updateSelectedFareSummary);
$("reservationCounter").addEventListener("change",async e=>{selectedReservationCounter=e.target.value;await loadReservationAccess();});
$("closeDetailModal").addEventListener("click",closeModal);
$("tripDockDetails").addEventListener("click",showTripStatus);
$("detailModal").addEventListener("click",e=>{if(e.target===$("detailModal"))closeModal();});
$("sellButton").addEventListener("click",sellSelected);
$("reserveButton").addEventListener("click",reserveSelected);
$("bookingModeSwitch").querySelectorAll("[data-booking-mode]").forEach(button=>button.addEventListener("click",()=>setBookingMode(button.dataset.bookingMode)));
$("signOut").addEventListener("click",async()=>{const released=await releaseSelectedHolds();if(!released){message("actionMessage","Hold Release হয়নি। Seat Hold শেষ হওয়ার জন্য অপেক্ষা করুন অথবা আবার চেষ্টা করুন।","error");return;}await supabase.auth.signOut();profile=null;activeTrip=null;selectedSeats.clear();$("password").value="";$("roleToolsGrid").innerHTML="";$("roleTools").classList.add("hidden");view("loginView");});
async function restore(){
  if(loginAttemptInProgress)return;
  try {
    const {data,error}=await supabase.auth.getSession();
    if(loginAttemptInProgress)return;
    if(error)throw error;
    if(!data.session)return;
    holdReleaseAccessToken=data.session.access_token||null;
    const {data:u,error:authError}=await supabase.auth.getUser();
    if(loginAttemptInProgress)return;
    if(authError)throw authError;
    if(!u?.user)return;
    const {data:p,error:profileError}=await supabase.from("profiles")
      .select("id,login_id,full_name,role,id_type,company_id,counter_id,default_boarding_point,region,schedule_regions,is_active,mobile_number")
      .eq("id",u.user.id).maybeSingle();
    if(loginAttemptInProgress)return;
    if(profileError)throw profileError;
    if(!p||!["counter_operator","company_manager","super_admin","nb_sub_manager","dhaka_sub_manager"].includes(p.role)||p.is_active===false)return;
    if(p.role==="counter_operator"&&(!p.company_id||!p.counter_id))return;
    if(["company_manager","nb_sub_manager","dhaka_sub_manager"].includes(p.role)&&!p.company_id)return;
    profile=p;
    $("hello").textContent="স্বাগতম, "+(p.full_name||p.login_id);
    $("identity").textContent=roleName(p.role)+" · "+p.login_id;
    view("homeView");
    await loadTrips();
  } catch(error) {
    console.warn("BUSNEX saved-session restore failed:",error);
    message("loginMessage","আগের Login Session যাচাই করা যায়নি: "+(error?.message||"আবার Login করুন।"),"error");
  }
}
restore();
// PWA install + automatic, safe app updates for every installed Counter App.
let deferredInstallPrompt=null;
const updateBanner=$("appUpdateBanner"),upgradeButton=$("upgradeAppButton"),installButton=$("installAppButton");
function showAppBanner(title,message){$("appUpdateTitle").textContent=title;$("appUpdateMessage").textContent=message;updateBanner.classList.remove("hidden");}
let pendingAppUpdate=null;
function applyUpdateWhenSafe(){
 if(!pendingAppUpdate?.waiting)return;
 const safeToReload=!$("tripView")||$("tripView").classList.contains("hidden");
 if(!safeToReload){
  showAppBanner("BUSNEX Update প্রস্তুত","চলমান Trip-এর কাজ নিরাপদ রাখতে শিডিউল স্ক্রিনে ফিরলেই App নিজে Update হবে।");
  upgradeButton.classList.add("hidden");
  return;
 }
 showAppBanner("BUSNEX App Update হচ্ছে","নতুন সংস্করণ স্বয়ংক্রিয়ভাবে চালু হচ্ছে…");
 upgradeButton.classList.add("hidden");
 pendingAppUpdate.waiting.postMessage({type:"SKIP_WAITING"});
}
function showUpgradeAvailable(registration){
 if(!registration.waiting)return;
 pendingAppUpdate=registration;
 applyUpdateWhenSafe();
}
if("serviceWorker" in navigator && location.protocol!=="file:"){
 navigator.serviceWorker.addEventListener("controllerchange",()=>{if(!window.__busnexUpdateReloaded){window.__busnexUpdateReloaded=true;location.reload();}});
 navigator.serviceWorker.register("./sw.js").then(registration=>{
  showUpgradeAvailable(registration);
  registration.addEventListener("updatefound",()=>{
   const installing=registration.installing;if(!installing)return;
   installing.addEventListener("statechange",()=>{
    if(installing.state==="installed"&&navigator.serviceWorker.controller)showUpgradeAvailable(registration);
   });
  });
  const checkForUpdate=()=>{
   if(!navigator.onLine)return;
   applyUpdateWhenSafe();
   registration.update().then(()=>{
    if(registration.waiting)showUpgradeAvailable(registration);
   }).catch(error=>console.warn("BUSNEX update check failed",error));
  };
  window.addEventListener("focus",checkForUpdate);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkForUpdate();});
  window.addEventListener("online",checkForUpdate);
  checkForUpdate();
  setInterval(checkForUpdate,15000);
 }).catch(error=>console.warn("PWA shell cache unavailable",error));
}
window.addEventListener("beforeinstallprompt",event=>{
 event.preventDefault();deferredInstallPrompt=event;
 showAppBanner("BUSNEX Counter App ইনস্টল করুন","হোম স্ক্রিন থেকে দ্রুত App চালু করুন।");
 installButton.classList.remove("hidden");
});
installButton.addEventListener("click",async()=>{
 if(!deferredInstallPrompt)return;
 deferredInstallPrompt.prompt();
 await deferredInstallPrompt.userChoice;
 deferredInstallPrompt=null;installButton.classList.add("hidden");updateBanner.classList.add("hidden");
});
window.addEventListener("appinstalled",()=>{deferredInstallPrompt=null;installButton.classList.add("hidden");updateBanner.classList.add("hidden");});
if(/iphone|ipad|ipod/i.test(navigator.userAgent)&&!window.navigator.standalone&&!matchMedia("(display-mode: standalone)").matches){
 showAppBanner("BUSNEX App ইনস্টল করুন","Safari-তে Share → Add to Home Screen নির্বাচন করুন।");
}