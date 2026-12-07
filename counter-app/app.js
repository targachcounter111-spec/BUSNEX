import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://ikjjmiddgpruufxtyqmd.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_8F63OX2XxhCXgGFUCEzWQA_0o";
const FUNCTION_NAME = "clever-service";
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
const $ = id => document.getElementById(id);
let profile = null, activeTrip = null;

function message(id,text,type=""){const el=$(id);el.textContent=text;el.className="message "+type;}
function view(id){["loginView","homeView","tripView"].forEach(x=>$(x).classList.toggle("hidden",x!==id));$("signOut").classList.toggle("hidden",id==="loginView");}
function roleName(role){return ({counter_operator:"Counter Operator",company_manager:"Company Manager",super_admin:"Super Admin",nb_sub_manager:"NB Sub Manager",dhaka_sub_manager:"Dhaka Sub Manager"})[role]||role||"BUSNEX User";}
function formatDate(value){return value?new Date(value).toLocaleString("bn-BD",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Dhaka"}):"—";}

async function login(login_id,password){
 const {data,error}=await supabase.functions.invoke(FUNCTION_NAME,{body:{login_id,password}});
 if(error)throw error;
 if(!data)throw new Error("সার্ভার থেকে উত্তর পাওয়া যায়নি।");
 let session=data.session||((data.access_token&&data.refresh_token)?{access_token:data.access_token,refresh_token:data.refresh_token}:null);
 if(session){const {error:e}=await supabase.auth.setSession(session);if(e)throw e;}
 else if(data.success!==true)throw new Error(data.error||"লগইন সফল হয়নি।");
 profile=data.profile||null;
 if(!profile){const {data:u,error:ue}=await supabase.auth.getUser();if(ue)throw ue;if(!u?.user)throw new Error("Auth session পাওয়া যায়নি।");const {data:p,error:pe}=await supabase.from("profiles").select("id,login_id,full_name,role,company_id,counter_id,default_boarding_point,region,schedule_regions,is_active,mobile_number").eq("id",u.user.id).maybeSingle();if(pe)throw pe;profile=p;}
 if(!profile)throw new Error("আপনার BUSNEX Profile পাওয়া যায়নি।");
 if(profile.is_active===false)throw new Error("এই Login ID বর্তমানে বন্ধ রয়েছে।");
 if(profile.role!=="counter_operator")throw new Error("এই অ্যাপের প্রথম সংস্করণ শুধু Counter Operator ID-এর জন্য।");
 if(!profile.company_id||!profile.counter_id)throw new Error("আপনার Company বা Counter Assignment পাওয়া যায়নি।");
}

async function loadTrips(){
 $("tripList").innerHTML='<div class="empty">শিডিউল লোড হচ্ছে...</div>';message("tripMessage","");
 const now=new Date();const end=new Date(now.getTime()+14*86400000);
 let q=supabase.from("trips").select("id,departure_time,arrival_time,ticket_price,status,coach_number,supervisor_name,supervisor_phone,route:routes(starting_point,ending_point,region),bus:buses(bus_name,registration_number,total_seats)").eq("company_id",profile.company_id).is("archived_at",null).gte("departure_time",now.toISOString()).lt("departure_time",end.toISOString()).order("departure_time",{ascending:true}).limit(100);
 const regions=Array.isArray(profile.schedule_regions)?profile.schedule_regions.filter(Boolean):[];
 if(regions.length)q=q.in("route.region",regions);
 const {data,error}=await q;
 if(error){$("tripList").innerHTML="";message("tripMessage","শিডিউল লোড হয়নি: "+error.message,"error");return;}
 const rows=data||[];
 if(!rows.length){$("tripList").innerHTML='<div class="empty">আগামী ১৪ দিনের কোনো অনুমোদিত শিডিউল পাওয়া যায়নি।</div>';return;}
 $("tripList").innerHTML="";
 rows.forEach(t=>{const route=t.route||{},bus=t.bus||{};const card=document.createElement("article");card.className="trip-card";const title=document.createElement("div");title.className="trip-route";title.textContent=(route.starting_point||"—")+" → "+(route.ending_point||"—");const status=document.createElement("span");status.className="status";status.textContent=t.status||"scheduled";const meta=document.createElement("div");meta.className="trip-meta";[formatDate(t.departure_time),"Coach: "+(t.coach_number||bus.registration_number||bus.bus_name||"—"),"৳"+(t.ticket_price??"—"),route.region||""].filter(Boolean).forEach(s=>{const span=document.createElement("span");span.textContent=s;meta.append(span);});const button=document.createElement("button");button.className="primary";button.textContent="সিট দেখুন";button.addEventListener("click",()=>openTrip(t));card.append(title,status,meta,button);$("tripList").append(card);});
}

async function openTrip(trip){activeTrip=trip;const route=trip.route||{},bus=trip.bus||{};$("tripDetails").innerHTML="";const h=document.createElement("h2");h.textContent=(route.starting_point||"—")+" → "+(route.ending_point||"—");const p=document.createElement("p");p.textContent=formatDate(trip.departure_time)+" · "+(trip.coach_number||bus.registration_number||"");$("tripDetails").append(h,p);view("tripView");await loadSeats();}
async function loadSeats(){if(!activeTrip)return;$("seatGrid").innerHTML="";message("seatMessage","সিটের অবস্থা লোড হচ্ছে...");const {data,error}=await supabase.from("trip_seats").select("seat_number,status").eq("trip_id",activeTrip.id).order("seat_number",{ascending:true});if(error){message("seatMessage","সিট লোড হয়নি: "+error.message,"error");return;}if(!data?.length){message("seatMessage","এই ট্রিপের সিট পাওয়া যায়নি।","error");return;}message("seatMessage",data.length+"টি সিট পাওয়া গেছে।","ok");data.forEach(s=>{const b=document.createElement("div");b.className="seat";const status=(s.status||"available").toLowerCase();if(status==="sold")b.classList.add("sold");else if(["held","reserved"].includes(status))b.classList.add("reserved");else if(status==="blocked")b.classList.add("blocked");b.textContent=s.seat_number;$("seatGrid").append(b);});}

$("loginForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("loginButton");button.disabled=true;button.textContent="লগইন হচ্ছে...";message("loginMessage","");try{await login($("loginId").value.trim(),$("password").value);$("hello").textContent="স্বাগতম, "+(profile.full_name||profile.login_id);$("identity").textContent=roleName(profile.role)+" · "+profile.login_id;view("homeView");await loadTrips();}catch(err){message("loginMessage",err.message||"লগইন করা যায়নি।","error");}finally{button.disabled=false;button.textContent="লগইন করুন";}});
$("refreshTrips").addEventListener("click",loadTrips);$("backTrips").addEventListener("click",()=>view("homeView"));$("refreshSeats").addEventListener("click",loadSeats);
$("signOut").addEventListener("click",async()=>{await supabase.auth.signOut();profile=null;activeTrip=null;$("password").value="";view("loginView");});
async function restore(){const {data}=await supabase.auth.getSession();if(!data.session)return;const {data:u,error}=await supabase.auth.getUser();if(error||!u?.user)return;const {data:p}=await supabase.from("profiles").select("id,login_id,full_name,role,company_id,counter_id,default_boarding_point,region,schedule_regions,is_active,mobile_number").eq("id",u.user.id).maybeSingle();if(!p||p.role!=="counter_operator"||p.is_active===false)return;profile=p;$("hello").textContent="স্বাগতম, "+(p.full_name||p.login_id);$("identity").textContent=roleName(p.role)+" · "+p.login_id;view("homeView");await loadTrips();}
restore();
if("serviceWorker" in navigator && location.protocol!=="file:"){navigator.serviceWorker.register("./sw.js").catch(error=>console.warn("PWA shell cache unavailable",error));}
