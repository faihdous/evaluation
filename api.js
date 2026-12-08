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
