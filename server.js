
const http = require("http");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.ADMIN_PASSWORD;

if (!PASSWORD) {
  throw new Error("Set ADMIN_PASSWORD in Render environment variables");
}

const sessions = new Map();
const locations = new Map();

const hash = value =>
  crypto.createHash("sha256").update(value).digest("hex");

function cookie(req, name) {
  const cookies = (req.headers.cookie || "").split(";");
  const item = cookies.find(x => x.trim().startsWith(name + "="));
  return item ? item.trim().slice(name.length + 1) : "";
}

function json(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(data));
}

function body(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", chunk => {
      data += chunk;
      if (data.length > 10000) reject(new Error("Too large"));
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function validPoint(data) {
  return typeof data.latitude === "number" &&
    typeof data.longitude === "number" &&
    Number.isFinite(data.latitude) &&
    Number.isFinite(data.longitude) &&
    data.latitude >= -90 && data.latitude <= 90 &&
    data.longitude >= -180 && data.longitude <= 180;
}

function admin(req) {
  const token = cookie(req, "gt_session");
  const session = sessions.get(token);
  return !!session && session > Date.now();
}

function cleanLocations() {
  const now = Date.now();
  for (const [id, item] of locations) {
    if (now - item.updatedAt > 5 * 60 * 1000) {
      locations.delete(id);
    }
  }
}

const home = `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GeoTrack</title>
<link rel="stylesheet"
 href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
*{box-sizing:border-box}
body{margin:0;background:#101827;color:white;font-family:Tahoma,Arial}
header{background:#172438;padding:16px;text-align:center}
#map{height:58vh;min-height:320px}
.panel{max-width:600px;margin:auto;padding:22px;text-align:center}
button{border:0;border-radius:9px;padding:14px 20px;
background:#1688ff;color:white;font-size:15px;cursor:pointer;margin:7px}
button:disabled{opacity:.5}
.stop{background:#d63d48}
label{display:block;line-height:2;margin:16px}
#status{color:#b9c9dc;line-height:2}
</style>
</head>
<body>
<header>
<h2>GeoTrack</h2>
<p>نقشه و اشتراک‌گذاری اختیاری موقعیت</p>
</header>
<div id="map"></div>
<div class="panel">
<h3>اشتراک‌گذاری موقعیت</h3>
<p>نقشه عمومی است. موقعیت تو فقط پس از رضایت و تأیید مجوز مرورگر برای مدیر سایت ارسال می‌شود.</p>
<label>
<input type="checkbox" id="consent">
با آگاهی از اشتراک‌گذاری مختصاتم با مدیر سایت موافقم.
</label>
<button id="start" disabled>شروع اشتراک‌گذاری</button>
<button id="stop" class="stop" disabled>توقف اشتراک‌گذاری</button>
<p id="status">اشتراک‌گذاری خاموش است.</p>
</div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const map=L.map("map").setView([35.7,51.4],5);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{
 attribution:"&copy; OpenStreetMap contributors"
}).addTo(map);

const consent=document.getElementById("consent");
const start=document.getElementById("start");
const stop=document.getElementById("stop");
const status=document.getElementById("status");
let watch=null, locationId=null, marker=null, shareToken=null;

consent.onchange=()=>start.disabled=!consent.checked;

function token(){
 const bytes=new Uint8Array(32);
 crypto.getRandomValues(bytes);
 return Array.from(bytes).map(x=>x.toString(16).padStart(2,"0")).join("");
}

async function send(url,method,data){
 const response=await fetch(url,{
  method,
  headers:{
   "Content-Type":"application/json",
   "X-Share-Token":shareToken||""
  },
  body:JSON.stringify(data)
 });
 if(!response.ok)throw new Error("ارسال اطلاعات ناموفق بود");
 return response.json();
}

async function updatePosition(position){
 if(!consent.checked)return;
 const latitude=position.coords.latitude;
 const longitude=position.coords.longitude;
 const point={latitude,longitude};

 try{
  if(!locationId){
   const result=await send("/api/location","POST",{
    ...point,consent:true,shareToken
   });
   locationId=result.id;
  }else{
   await send("/api/location/"+encodeURIComponent(locationId),"PUT",point);
  }

  const coords=[latitude,longitude];
  if(marker)marker.setLatLng(coords);
  else marker=L.marker(coords).addTo(map);

  map.setView(coords,15);
  status.textContent="اشتراک‌گذاری موقعیت فعال است.";
 }catch(error){
  status.textContent=error.message;
 }
}

start.onclick=()=>{
 if(!consent.checked)return;
 if(!navigator.geolocation){
  status.textContent="مرورگر از مکان‌یابی پشتیبانی نمی‌کند.";
  return;
 }

 shareToken=token();
 start.disabled=true;
 stop.disabled=false;
 status.textContent="در انتظار اجازه مکان‌یابی...";

 watch=navigator.geolocation.watchPosition(
  updatePosition,
  error=>{
   status.textContent="مکان‌یابی انجام نشد؛ مجوز مرورگر را بررسی کن.";
   stopSharing();
  },
  {enableHighAccuracy:true,maximumAge:5000,timeout:20000}
 );
};

async function stopSharing(){
 if(watch!==null){
  navigator.geolocation.clearWatch(watch);
  watch=null;
 }
 if(locationId&&shareToken){
  try{
   await send("/api/location/"+encodeURIComponent(locationId),"DELETE",{});
  }catch(e){}
 }
 locationId=null;
 shareToken=null;
 consent.checked=false;
 start.disabled=true;
 stop.disabled=true;
 status.textContent="اشتراک‌گذاری متوقف شد.";
}

stop.onclick=stopSharing;
</script>
</body>
</html>`;

const dashboard = `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GeoTrack Dashboard</title>
<link rel="stylesheet"
 href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
*{box-sizing:border-box}
body{margin:0;background:#101827;color:white;font-family:Tahoma,Arial}
header{background:#172438;padding:16px;text-align:center}
.panel{text-align:center;padding:20px}
input{padding:13px;border:0;border-radius:8px;width:min(90%,350px);margin:10px}
button{padding:12px 20px;border:0;border-radius:8px;background:#1688ff;color:white;cursor:pointer}
#map{height:55vh;min-height:300px;display:none}
#admin{display:none}
.person{background:#172438;padding:14px;margin:10px;border-radius:9px;line-height:2}
#logout{background:#d63d48}
</style>
</head>
<body>
<header><h2>GeoTrack Dashboard</h2><p>پنل خصوصی مدیریت</p></header>
<div class="panel" id="login">
<h3>ورود مدیر</h3>
<form id="loginForm">
<input id="password" type="password" placeholder="رمز مدیریت" required>
<br><button>ورود</button>
</form>
<p id="message"></p>
</div>
<div id="admin">
<div class="panel">
<h3>موقعیت‌های اشتراک‌گذاری‌شده</h3>
<p id="count">در حال دریافت...</p>
<button id="logout">خروج</button>
</div>
<div id="map"></div>
<div id="locations"></div>
</div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
let map=null;
const markers=new Map();
const login=document.getElementById("login");
const admin=document.getElementById("admin");
const message=document.getElementById("message");

document.getElementById("loginForm").onsubmit=async e=>{
 e.preventDefault();
 message.textContent="در حال بررسی...";
 const response=await fetch("/api/login",{
  method:"POST",
  headers:{"Content-Type":"application/json"},
  body:JSON.stringify({password:document.getElementById("password").value})
 });
 const result=await response.json();
 if(!response.ok){
  message.textContent=result.error||"ورود ناموفق بود";
  return;
 }
 showDashboard();
};

function showDashboard(){
 login.style.display="none";
 admin.style.display="block";
 document.getElementById("map").style.display="block";
 map=L.map("map").setView([35.7,51.4],5);
 L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{
  attribution:"&copy; OpenStreetMap contributors"
 }).addTo(map);
 loadLocations();
 setInterval(loadLocations,5000);
}

async function loadLocations(){
 try{
  const response=await fetch("/api/locations");
  if(response.status===401){location.reload();return;}
  if(!response.ok)return;
  const data=await response.json();
  document.getElementById("count").textContent=
   "تعداد اشتراک‌گذاری‌های فعال: "+data.length;

  const active=new Set(data.map(x=>x.id));
  for(const [id,marker] of markers){
   if(!active.has(id)){map.removeLayer(marker);markers.delete(id);}
  }

  const list=document.getElementById("locations");
  list.replaceChildren();

  data.forEach((item,index)=>{
   const point=[item.latitude,item.longitude];
   let marker=markers.get(item.id);
   if(marker)marker.setLatLng(point);
   else{
    marker=L.marker(point).addTo(map);
    markers.set(item.id,marker);
   }
   marker.bindPopup("اشتراک‌گذاری شماره "+(index+1));

   const card=document.createElement("div");
   card.className="person";
   const coords=document.createElement("p");
   coords.textContent="عرض جغرافیایی: "+item.latitude.toFixed(6)+
    " | طول جغرافیایی: "+item.longitude.toFixed(6);
   const time=document.createElement("p");
   time.textContent="آخرین به‌روزرسانی: "+
    new Date(item.updatedAt).toLocaleTimeString();
   const button=document.createElement("button");
   button.textContent="نمایش روی نقشه";
   button.onclick=()=>{map.setView(point,16);marker.openPopup();};
   card.append(coords,time,button);
   list.append(card);
  });
 }catch(error){}
}

document.getElementById("logout").onclick=async()=>{
 await fetch("/api/logout",{method:"POST"});
 location.reload();
};
</script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");

  if (req.method === "GET" && path === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(home);
  }

  if (req.method === "GET" && path === "/dashboard") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(dashboard);
  }

  try {
    if (req.method === "POST" && path === "/api/login") {
      const data = await body(req);
      const a = Buffer.from(String(data.password || ""));
      const b = Buffer.from(PASSWORD);

      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return json(res, 401, { error: "رمز ورود اشتباه است" });
      }

      const token = crypto.randomBytes(32).toString("hex");
      sessions.set(token, Date.now() + 8 * 60 * 60 * 1000);

      res.setHeader("Set-Cookie",
        "gt_session=" + token +
        "; HttpOnly; Path=/; SameSite=Strict; Max-Age=28800" +
        (process.env.NODE_ENV === "production" ? "; Secure" : "")
      );

      return json(res, 200, { success: true });
    }

    if (req.method === "POST" && path === "/api/logout") {
      const token = cookie(req, "gt_session");
      sessions.delete(token);
      res.setHeader("Set-Cookie",
        "gt_session=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0" +
        (process.env.NODE_ENV === "production" ? "; Secure" : "")
      );
      return json(res, 200, { success: true });
    }

    if (req.method === "GET" && path === "/api/locations") {
      if (!admin(req)) return json(res, 401, { error: "Unauthorized" });
      cleanLocations();
      return json(res, 200, [...locations.values()].map(
        ({ id, latitude, longitude, updatedAt }) =>
          ({ id, latitude, longitude, updatedAt })
      ));
    }

    if (req.method === "POST" && path === "/api/location") {
      const data = await body(req);
      if (data.consent !== true ||
          typeof data.shareToken !== "string" ||
          data.shareToken.length < 32 ||
          !validPoint(data)) {
        return json(res, 400, { error: "اطلاعات یا رضایت معتبر نیست" });
      }

      const id = crypto.randomUUID();
      locations.set(id, {
        id,
        owner: hash(data.shareToken),
        latitude: data.latitude,
        longitude: data.longitude,
        updatedAt: Date.now()
      });

      return json(res, 200, { success: true, id });
    }

    const match = path.match(/^\/api\/location\/([a-f0-9-]+)$/);

    if (match && ["PUT", "DELETE"].includes(req.method)) {
      const item = locations.get(match[1]);
      const supplied = req.headers["x-share-token"] || "";

      if (!item || !crypto.timingSafeEqual(
        Buffer.from(item.owner, "hex"),
        Buffer.from(hash(supplied), "hex")
      )) {
        return json(res, 403, { error: "دسترسی مجاز نیست" });
      }

      if (req.method === "DELETE") {
        locations.delete(match[1]);
        return json(res, 200, { success: true });
      }

      const data = await body(req);
      if (!validPoint(data)) {
        return json(res, 400, { error: "مختصات نامعتبر" });
      }

      item.latitude = data.latitude;
      item.longitude = data.longitude;
      item.updatedAt = Date.now();

      return json(res, 200, { success: true });
    }

    return json(res, 404, { error: "Not found" });

  } catch (error) {
    return json(res, 400, { error: "درخواست نامعتبر است" });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("GeoTrack is running on port " + PORT);
});
