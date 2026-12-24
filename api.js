(function(){
  const endpoint = window.ATTENDANCE_API_URL || '';
  function ensureEndpoint(){
    if(!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(endpoint))
      throw new Error('Chưa cấu hình URL Google Apps Script trong config.js');
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // Chờ lâu dần + ngẫu nhiên (jitter) để nhiều máy cùng thử lại không dồn vào một thời điểm.
  const backoff = n => Math.min(8000, 1500 * Math.pow(2, n - 1)) + Math.random() * 1000;

  function getOnce(action, params, timeoutMs){
    ensureEndpoint();
    return new Promise((resolve,reject)=>{
      const cb='ddcb_'+Date.now()+'_'+Math.random().toString(36).slice(2);
      const query=new URLSearchParams(Object.assign({action,callback:cb},params||{}));
      const script=document.createElement('script');
      const timer=setTimeout(()=>{cleanup();reject(new Error('Hết thời gian chờ API.'));},timeoutMs);
      function cleanup(){clearTimeout(timer);delete window[cb];script.remove();}
      window[cb]=res=>{cleanup();resolve(res);};
      script.onerror=()=>{cleanup();reject(new Error('Không kết nối được API.'));};
      script.src=endpoint+'?'+query.toString();
      document.head.appendChild(script);
    });
  }

  function postOnce(action, data, timeoutMs){
    ensureEndpoint();
    return new Promise((resolve,reject)=>{
      const nonce='n'+Date.now()+Math.random().toString(36).slice(2);
      const iframe=document.createElement('iframe');
      iframe.name='dd_frame_'+nonce;iframe.hidden=true;
      const form=document.createElement('form');
      form.method='POST';form.action=endpoint;form.target=iframe.name;form.hidden=true;
      const input=document.createElement('input');
      input.name='payload';input.type='hidden';
      input.value=JSON.stringify({action,data:data||{},nonce});
      form.appendChild(input);
      const timer=setTimeout(()=>{cleanup();reject(new Error('Hết thời gian chờ phản hồi từ máy chủ.'));},timeoutMs);
      function cleanup(){clearTimeout(timer);window.removeEventListener('message',onMessage);form.remove();iframe.remove();}
      function onMessage(ev){
        if(!ev.data||ev.data.type!=='DD_API_RESULT'||ev.data.nonce!==nonce)return;
        cleanup();
        resolve(ev.data.result);
      }
      window.addEventListener('message',onMessage);
      document.body.appendChild(iframe);document.body.appendChild(form);form.submit();
    });
  }

  // Chạy lại khi lỗi mạng/hết thời gian, hoặc khi máy chủ báo "retry" (bận / đang xử lý yêu cầu trước).
  // Với thao tác ghi dữ liệu, truyền reqId trong data để máy chủ không ghi trùng khi thử lại.
  function withRetry(once, opts){
    const retries=Math.max(0,opts.retries|0);
    let attempt=0;
    function run(){
      attempt++;
      return once().then(res=>{
        if(res&&(res.retry||res.pending)&&attempt<=retries){
          if(opts.onRetry)opts.onRetry(attempt,retries);
          return sleep(backoff(attempt)).then(run);
        }
        return res;
      },err=>{
        if(attempt<=retries){
          if(opts.onRetry)opts.onRetry(attempt,retries);
          return sleep(backoff(attempt)).then(run);
        }
        throw err;
      });
    }
    return run();
  }

  function get(action, params, opts){
    opts=opts||{};
    return withRetry(()=>getOnce(action,params,opts.timeout||15000),{retries:opts.retries==null?1:opts.retries,onRetry:opts.onRetry});
  }
  function post(action,data,opts){
    opts=opts||{};
    return withRetry(()=>postOnce(action,data,opts.timeout||60000),{retries:opts.retries||0,onRetry:opts.onRetry});
  }
  window.AttendanceAPI={get,post};
})();
