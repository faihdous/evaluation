// اتصال الصفحات بالسيرفر (بدل localStorage)
// لو الصفحات على سيرفر غير سيرفر الـ API، غيّر API_BASE إلى عنوانه، مثل: "http://192.168.1.50:8080"
const API_BASE = "";
const TOKEN_KEY = "evaluation_token_v1";
const USER_KEY = "evaluation_user_v1";

const API = {
  token(){ return sessionStorage.getItem(TOKEN_KEY) || ""; },
  user(){
    try{ return JSON.parse(sessionStorage.getItem(USER_KEY) || "null"); }catch(e){ return null; }
  },
  logout(){
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  },
  async request(method, path, body){
    const headers = {};
    if(body !== undefined) headers["Content-Type"] = "application/json";
    const t = API.token();
    if(t) headers["Authorization"] = "Bearer " + t;
    let res;
    try{
      res = await fetch(API_BASE + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body)
      });
    }catch(e){
      throw new Error("تعذّر الاتصال بالسيرفر");
    }
    let data = {};
    try{ data = await res.json(); }catch(e){}
    if(res.status === 401 && path !== "/api/login" && path !== "/api/change-password"){
      API.logout();
    }
    if(!res.ok){
      const err = new Error(data.error || "حدث خطأ");
      err.status = res.status;
      throw err;
    }
    return data;
  },
  get(path){ return API.request("GET", path); },
  post(path, body){ return API.request("POST", path, body || {}); },
  del(path){ return API.request("DELETE", path); },
  async login(username, password){
    const data = await API.post("/api/login", { username, password });
    sessionStorage.setItem(TOKEN_KEY, data.token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(data.user));
    return data.user;
  },
  async changePasswordPrompt(){
    const oldPassword = prompt("كلمة السر الحالية:");
    if(!oldPassword) return null;
    const newPassword = prompt("كلمة السر الجديدة (8 أحرف على الأقل):");
    if(!newPassword) return null;
    if(prompt("أعد كتابة كلمة السر الجديدة:") !== newPassword){
      throw new Error("كلمتا السر غير متطابقتين");
    }
    await API.post("/api/change-password", { oldPassword, newPassword });
    return true;
  }
};

// يعيد رسم الصفحة بدون ما يسكّر تفاصيل الموظفين المفتوحة أو يحرّك مكان القراءة
function renderKeepingPlace(wrap, render){
  const nameOf = (d) => d.querySelector("[data-print-emp]")?.getAttribute("data-print-emp");
  const open = new Set([...wrap.querySelectorAll("details[open]")].map(nameOf));
  const y = window.scrollY;
  render();
  wrap.querySelectorAll("details").forEach(d => { if(open.has(nameOf(d))) d.open = true; });
  window.scrollTo({ top: y, behavior: "instant" });
}

// الآيفون والآيباد (الآيباد الجديد يعرّف نفسه كأنه ماك)
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

// يرسم بطاقة باركود المركز بنفس تصميم qr.html ويرجعها ملف PDF من صفحة A4 وحدة
async function makeQrPdf(center){
  const loadImage = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const W = 2110, H = 2982;
  const svg = center.svg.replace("<svg ", '<svg width="1000" height="1000" ');
  const [bg, logo, qr] = await Promise.all([
    loadImage("qrbg.webp"), loadImage("logo.png"), loadImage("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg))
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
  g.drawImage(bg, 0, 0, W, H);

  const logoW = W * 0.27, logoH = logoW * logo.naturalHeight / logo.naturalWidth;
  g.drawImage(logo, (W - logoW) / 2, H * 0.105 - logoH / 2, logoW, logoH);

  const font = (px) => `900 ${px}px system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif`;
  let size = W * 0.052;
  g.direction = "rtl"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#0b2a6b";
  g.font = font(size);
  const textW = g.measureText(center.name).width;
  if(textW > W * 0.80) g.font = font(size * W * 0.80 / textW);
  g.fillText(center.name, W / 2, H * 0.412);

  const q = W * 0.28;
  g.imageSmoothingEnabled = false;
  g.drawImage(qr, W * 0.501 - q / 2, H * 0.771 - q / 2, q, q);

  const blob = await new Promise(r => canvas.toBlob(r, "image/jpeg", 0.92));
  const jpeg = new Uint8Array(await blob.arrayBuffer());

  const enc = new TextEncoder(), parts = [], offsets = [];
  let pos = 0;
  const add = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); pos += b.length; };
  const obj = (n, body) => { offsets[n] = pos; add(`${n} 0 obj\n`); body.forEach(add); add("\nendobj\n"); };
  const draw = "q 595.28 0 0 841.89 0 0 cm /Im0 Do Q";
  add("%PDF-1.4\n");
  obj(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj(2, ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"]);
  obj(3, ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"]);
  obj(4, [`<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, "\nendstream"]);
  obj(5, [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`]);
  const xref = pos;
  add("xref\n0 6\n0000000000 65535 f \n" + [1,2,3,4,5].map(n => String(offsets[n]).padStart(10, "0") + " 00000 n \n").join(""));
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new File(parts, `باركود ${center.name}.pdf`, { type: "application/pdf" });
}
