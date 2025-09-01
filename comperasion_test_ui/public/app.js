// IIFE to avoid globals. English comments everywhere.
(() => {
  const qs  = (s) => document.querySelector(s);
  const qsa = (s) => Array.from(document.querySelectorAll(s));

  /* ------------------ State ------------------ */
  const state = {
    files: { identify: null, verify1: null, verify2: null, compare: null },
    endpoints: {
      identify: localStorage.getItem("ep-identify") || "https://ai.api.fr.aiengines.ir/face-recognizer/upload-file",
      verify:   localStorage.getItem("ep-verify")   || "https://ai.api.fr.aiengines.ir/face-verification/verify",
      arcface:  localStorage.getItem("ep-arcface")  || "https://api.alavi.aiengines.ir/face-recognizer/upload-file"
    },
    useProxy: true,       // identify
    useProxyVer: true,    // verify
    useProxyCmp: true,    // compare (both)
    activeView: "orig"
  };

  // Reflect to Settings
  const epIdentifyEl = qs("#ep-identify");
  const epVerifyEl   = qs("#ep-verify");
  const epArcfaceEl  = qs("#ep-arcface");
  if (epIdentifyEl) epIdentifyEl.value = state.endpoints.identify;
  if (epVerifyEl)   epVerifyEl.value   = state.endpoints.verify;
  if (epArcfaceEl)  epArcfaceEl.value  = state.endpoints.arcface;

  const useProxyEl = qs("#use-proxy");
  const useProxyVerEl = qs("#use-proxy-ver");
  const useProxyCmpEl = qs("#cmp-use-proxy");
  if (useProxyEl) useProxyEl.checked = state.useProxy;
  if (useProxyVerEl) useProxyVerEl.checked = state.useProxyVer;
  if (useProxyCmpEl) useProxyCmpEl.checked = state.useProxyCmp;

  /* ------------------ Helpers ------------------ */
  function toast(msg, ms=2400){ const el=qs("#toast"); el.textContent=msg; el.style.display="block"; setTimeout(()=> el.style.display="none", ms); }

  function setPreview(imgEl, file){
    if(!file){ imgEl?.removeAttribute("src"); return; }
    const url = URL.createObjectURL(file);
    imgEl.src = url;
    imgEl.onload = () => URL.revokeObjectURL(url);
  }

  function waitImage(imgEl){
    return new Promise(res=>{
      if(!imgEl){ res(); return; }
      if(imgEl.complete && imgEl.naturalWidth>0){ res(); return; }
      imgEl.onload = () => res();
      imgEl.onerror = () => res();
    });
  }

  async function postForm(url, form, headers){
    // Always attempt to read text first so we can show upstream errors.
    const res = await fetch(url, { method:"POST", body:form, headers });
    const txt = await res.text();
    let data;
    try { data = JSON.parse(txt); } catch { data = { raw: txt }; }
    if(!res.ok){
      // Attach diagnostic data to the thrown error so UI can show it
      const err = new Error((data && (data.message || data.error)) || `HTTP ${res.status}`);
      err._debug = { url, status: res.status, body: (data?.upstream_text || txt) };
      throw err;
    }
    return data;
  }

  function buildCSV(rows){
    const keys = ["rank","id","name","score","db","img","url"];
    const esc = (v)=> `"${String(v ?? "").replace(/"/g,'""')}"`;
    const header = keys.map(esc).join(",");
    const lines = rows.map(r=> keys.map(k=> esc(r[k])).join(","));
    return [header, ...lines].join("\n");
  }
  function download(name, text, mime="text/csv"){
    const blob = new Blob([text], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=> URL.revokeObjectURL(a.href), 0);
  }

  /* ------------------ Sidebar + Tabs ------------------ */
  qs("#btn-collapse").addEventListener("click", () => document.body.classList.toggle("collapse"));
  qsa("#nav button").forEach(btn=>{
    btn.addEventListener("click", ()=>{
      qsa("#nav button").forEach(b=> b.classList.toggle("active", b===btn));
      const tab = btn.dataset.tab;
      qsa("main > section").forEach(sec => sec.classList.toggle("hidden", sec.id !== "tab-"+tab));
    });
  });

  /* ------------------ Dropzones ------------------ */
  function setupDropzone(el, key, previewImgEl){
    const input = el.querySelector("input");
    const accept = (file)=>{
      if(!file || !file.type.startsWith("image/")){ toast("Please choose an image."); return; }
      state.files[key] = file;
      setPreview(previewImgEl, file);
      if(key==="identify"){ qs("#id-result-image").classList.add("hidden"); qs("#seg-orig").classList.add("active"); qs("#seg-result").classList.remove("active"); state.activeView = "orig"; refreshIdentifyBtn(); }
      else if (key==="compare"){ refreshCompareBtn(); }
      else { refreshVerifyBtn(); }
    };
    ["dragenter","dragover"].forEach(ev=> el.addEventListener(ev, e=>{ e.preventDefault(); el.classList.add("drag"); }));
    ["dragleave","drop"].forEach(ev=> el.addEventListener(ev, e=>{ e.preventDefault(); el.classList.remove("drag"); }));
    el.addEventListener("drop", e=> accept(e.dataTransfer.files[0]));
    el.addEventListener("click", ()=> input.click());
    el.querySelector(".btn.secondary")?.addEventListener("click", e=>{ e.preventDefault(); input.click(); });
    input.addEventListener("change", ()=> accept(input.files[0]));
    window.addEventListener("paste", e=>{
      const visible = !el.closest("section").classList.contains("hidden");
      if(!visible) return;
      const item = Array.from(e.clipboardData.items).find(i=> i.type && i.type.startsWith("image/"));
      if(item) accept(item.getAsFile());
    });
  }
  setupDropzone(qs("#dz-identify"), "identify", qs("#id-orig-image"));
  setupDropzone(qs("#dz-v1"), "verify1", qs("#v-img1"));
  setupDropzone(qs("#dz-v2"), "verify2", qs("#v-img2"));
  setupDropzone(qs("#dz-compare"), "compare", qs("#cmp-orig"));

  /* ------------------ Identify (yours) ------------------ */
  function refreshIdentifyBtn(){ const b = qs("#btn-identify"); if(b) b.disabled = !state.files.identify; }
  qs("#id-minscore").addEventListener("input", e=> qs("#id-minscore-val").textContent = Number(e.target.value).toFixed(2));
  function switchView(view){
    state.activeView = view;
    const orig = qs("#id-orig-image"); const res  = qs("#id-result-image");
    if(view === "orig"){ orig.classList.remove("hidden"); res.classList.add("hidden"); }
    else { orig.classList.add("hidden"); res.classList.remove("hidden"); }
    qsa(".seg-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  }
  qs("#seg-orig").addEventListener("click", ()=> switchView("orig"));
  qs("#seg-result").addEventListener("click", ()=> switchView("result"));
  qs("#id-fit").addEventListener("change", (e)=>{
    const val = e.target.value;
    [qs("#id-orig-image"), qs("#id-result-image")].forEach(img=>{
      if(val === "width"){ img.style.width = "100%"; img.style.height = "auto"; img.style.objectFit = "contain"; }
      else { img.style.width = "auto"; img.style.height = "auto"; img.style.objectFit = val; }
    });
  });
  qs("#use-proxy").addEventListener("change", (e)=>{ state.useProxy = e.target.checked; });

  qs("#btn-identify").addEventListener("click", async ()=>{
    const file = state.files.identify;
    if(!file) return;
    const spin = qs("#spin-identify"); spin.classList.remove("hidden");
    qs("#btn-identify").disabled = true;
    const skel = qs("#id-skel"); skel.style.display = "block";

    const params = new URLSearchParams({
      is_video: "false",
      minimum_score: qs("#id-minscore").value || "0.6",
      distance_metric: qs("#id-metric").value || "cosine",
      model_name: qs("#id-model").value || "institute",
      page: "1",
      k_nearest: qs("#id-k").value || "5",
      dbs: qs("#id-dbs").value || "celebrities",
      draw: "true",
      return_result_image: "true"
    });

    const url = state.useProxy ? `/api/identify?${params.toString()}`
                               : `${state.endpoints.identify}?${params.toString()}`;

    const form = new FormData(); form.append("file", file, file.name);

    try{
      const data = await postForm(url, form);
      qs("#id-json").textContent = JSON.stringify(data, null, 2);
      qs("#id-json").classList.toggle("hidden", !qs("#id-show-json").checked);

      const resultImg = data?.recognized_frame?.recognized_faces?.[0]?.result_img || data?.recognized_frame?.result_img;
      if(resultImg){
        const imgEl = qs("#id-result-image");
        imgEl.src = resultImg.startsWith("data:") ? resultImg : `data:image/png;base64,${resultImg}`;
        await waitImage(imgEl);
        switchView("result");
      }
      renderCandidates("#id-rows", normalizeCandidatesGeneric(data), Number(qs("#id-minscore").value||0.6));
      toast("Identify: candidates updated.");
    }catch(err){
      console.error(err);
      toast(`Identify failed: ${err.message}`);
    }finally{
      skel.style.display = "none";
      spin.classList.add("hidden");
      qs("#btn-identify").disabled = false;
    }
  });

  qs("#id-reset").addEventListener("click", ()=>{
    state.files.identify = null;
    qs("#id-orig-image").removeAttribute("src");
    qs("#id-result-image").removeAttribute("src");
    switchView("orig");
    qs("#id-rows").innerHTML = "";
    qs("#id-json").textContent = ""; qs("#id-json").classList.add("hidden");
    refreshIdentifyBtn();
  });
  qs("#id-show-json").addEventListener("change", e=> qs("#id-json").classList.toggle("hidden", !e.target.checked));

  /* ------------------ Verify (yours) ------------------ */
  function refreshVerifyBtn(){ const b = qs("#btn-verify"); if(b) b.disabled = !(state.files.verify1 && state.files.verify2); }
  qs("#v-swap").addEventListener("click", ()=>{ const t = state.files.verify1; state.files.verify1 = state.files.verify2; state.files.verify2 = t; setPreview(qs("#v-img1"), state.files.verify1); setPreview(qs("#v-img2"), state.files.verify2); refreshVerifyBtn(); });
  qs("#use-proxy-ver").addEventListener("change", (e)=>{ state.useProxyVer = e.target.checked; });

  qs("#btn-verify").addEventListener("click", async ()=>{
    const spin = qs("#spin-verify"); spin.classList.remove("hidden");
    qs("#btn-verify").disabled = true;
    const params = new URLSearchParams({ threshold: qs("#v-threshold").value || "0.32", similarity_metric: qs("#v-metric").value || "cosine" });
    const url = state.useProxyVer ? `/api/verify?${params.toString()}`
                                  : `${state.endpoints.verify}?${params.toString()}`;

    const form = new FormData();
    form.append("file1", state.files.verify1, state.files.verify1.name);
    form.append("file2", state.files.verify2, state.files.verify2.name);

    try{
      const data = await postForm(url, form);
      qs("#v-json").textContent = JSON.stringify(data, null, 2);
      qs("#v-json").classList.toggle("hidden", !qs("#v-show-json").checked);
      const sim = Number(data.similarity || 0);
      const metric = data.similarity_metric || "cosine";
      const verified = Boolean(data.verified);
      qs("#v-result").textContent = verified ? "✅ Verified" : "❌ Not Verified";
      qs("#v-detail").textContent = `similarity (${metric}) = ${sim.toFixed(6)}`;
      toast(`Verification: ${verified ? "match" : "no match"}.`);
    }catch(err){
      console.error(err);
      toast(`Verify failed: ${err.message}`);
    }finally{
      spin.classList.add("hidden");
      refreshVerifyBtn();
    }
  });
  qs("#v-show-json").addEventListener("change", e=> qs("#v-json").classList.toggle("hidden", !e.target.checked));

  /* ------------------ Compare (1:N) ------------------ */
  function refreshCompareBtn(){ const b = qs("#btn-compare"); if(b) b.disabled = !state.files.compare; }
  if (useProxyCmpEl) useProxyCmpEl.addEventListener("change", (e)=> { state.useProxyCmp = e.target.checked; });

  // Normalize both APIs to a single schema
  function normalizeCandidatesGeneric(data){
    const out = [];
    const recFaces = data?.recognized_frame?.recognized_faces || [];
    const first = recFaces[0];
    const block = first?.db_specific_candidates?.[0];
    const db = block?.db || "";
    const candidates = block?.candidates || [];
    candidates.forEach((c, i)=>{
      let img = c.img || "";
      let url = c.url || "";
      if(!img && c.saved_path){
        if(/^https?:\/\//i.test(c.saved_path)) url = c.saved_path;
        else url = "https://" + String(c.saved_path).replace(/^\/+/, "");
      }
      out.push({
        rank: i+1,
        id: c.id || "",
        name: c.name || "—",
        score: Number(c.score ?? 0),
        db,
        img,
        url
      });
    });
    return out;
  }

  function renderCandidates(containerSel, rows, minScore=0.6){
    const cont = qs(containerSel);
    cont.innerHTML = "";
    rows.forEach(r=>{
      const row = document.createElement("div"); row.className = "row";
      const ava = document.createElement("div"); ava.className="avatar";
      const img = document.createElement("img");
      if(r.img){ img.src = r.img.startsWith("data:") ? r.img : `data:image/jpeg;base64,${r.img}`; }
      else if(r.url){ img.src = r.url; }
      img.style.width="100%"; img.style.height="100%"; img.style.objectFit="cover"; ava.appendChild(img);

      const info = document.createElement("div");
      info.innerHTML = `<div style="font-weight:700">#${r.rank} • ${r.name}</div>
                        <div class="muted small">ID: ${r.id} • DB: ${r.db}</div>`;

      const actions = document.createElement("div");
      const a = document.createElement("a"); a.href=r.url || "#"; a.target="_blank"; a.textContent = r.url ? "Open image" : "—";
      const copy = document.createElement("button"); copy.className="copy"; copy.textContent="Copy ID";
      copy.addEventListener("click", ()=> { navigator.clipboard.writeText(String(r.id || "")); toast("ID copied!"); });
      actions.appendChild(a); actions.appendChild(document.createElement("br")); actions.appendChild(copy);

      const sWrap = document.createElement("div");
      const sBar = document.createElement("div"); sBar.className = "scorebar " + (r.score >= minScore ? "ok" : "warn");
      const fill = document.createElement("span"); fill.style.width = Math.max(0, Math.min(100, r.score*100)).toFixed(2) + "%";
      sBar.appendChild(fill);
      const sText = document.createElement("div"); sText.className="scoretext"; sText.textContent = (r.score*100).toFixed(2) + "%";
      sWrap.appendChild(sBar); sWrap.appendChild(sText);

      row.appendChild(ava); row.appendChild(info); row.appendChild(actions); row.appendChild(sWrap);
      cont.appendChild(row);
    });
  }

  function jaccardTopK(leftRows, rightRows){
    const key = (x)=> (x.id && String(x.id)) || (x.name && String(x.name)) || "";
    const L = new Set(leftRows.map(key));
    const R = new Set(rightRows.map(key));
    const inter = [...L].filter(x=> R.has(x)).length;
    const uni = new Set([...L, ...R]).size || 1;
    return inter / uni;
  }

  // Compare click
  qs("#btn-compare").addEventListener("click", async ()=>{
    const file = state.files.compare;
    if(!file) return;

    const spin = qs("#spin-compare"); spin.classList.remove("hidden");
    qs("#btn-compare").disabled = true;

    // Build params
    const k = (qs("#cmp-k").value || "5");
    const min = (qs("#cmp-min").value || "0.4");
    const dbs = (qs("#cmp-dbs").value || "celebrities");

    // Left (your model)
    const leftParams = new URLSearchParams({
      is_video: "false",
      minimum_score: min,
      distance_metric: qs("#cmp-metric").value || "cosine",
      model_name: qs("#cmp-model-left").value || "institute",
      page: "1",
      k_nearest: k,
      dbs,
      draw: "false",
      return_result_image: "false"
    });
    const leftUrl = state.useProxyCmp ? `/api/identify?${leftParams.toString()}`
                                      : `${state.endpoints.identify}?${leftParams.toString()}`;

    // Right (ArcFace) — ensure url="" exists in query (server also appends it)
    const rightParams = new URLSearchParams({
      k_nearest: k,
      page: "1",
      minimum_score: min,
      dbs,
      model_name: qs("#cmp-model-right").value || "model2",
      rerank: "true",
      detect_head_poses: "false",
      detect_face_qualities: "false",
      url: "" // matches curl -F url=
    });
    const rightUrl = state.useProxyCmp ? `/api/identify-arcface?${rightParams.toString()}`
                                       : `${state.endpoints.arcface}?${rightParams.toString()}`;

    const formLeft = new FormData();  formLeft.append("file", file, file.name);
    const formRight = new FormData(); formRight.append("file", file, file.name); formRight.append("url", "");

    const debugBox = qs("#cmp-debug");
    const debugToggle = qs("#cmp-debug-toggle");

    try{
      const [leftData, rightData] = await Promise.all([
        postForm(leftUrl, formLeft),
        // If proxy is OFF, this likely fails due to CORS + missing Authorization in browser.
        postForm(rightUrl, formRight)
      ]);

      // JSON toggles
      const leftJsonEl  = qs("#cmp-json-left");
      const rightJsonEl = qs("#cmp-json-right");
      leftJsonEl.textContent  = JSON.stringify(leftData,  null, 2);
      rightJsonEl.textContent = JSON.stringify(rightData, null, 2);
      leftJsonEl.classList.toggle("hidden",  !qs("#cmp-json-left-toggle").checked);
      rightJsonEl.classList.toggle("hidden", !qs("#cmp-json-right-toggle").checked);

      // Normalize + render
      const leftRows  = normalizeCandidatesGeneric(leftData);
      const rightRows = normalizeCandidatesGeneric(rightData);
      renderCandidates("#cmp-rows-left",  leftRows,  Number(min));
      renderCandidates("#cmp-rows-right", rightRows, Number(min));

      // Metrics
      const top1L = leftRows[0]?.score ?? null;
      const top1R = rightRows[0]?.score ?? null;
      qs("#cmp-top1-left").textContent  = top1L!=null ? (top1L*100).toFixed(2) + "%" : "—";
      qs("#cmp-top1-right").textContent = top1R!=null ? (top1R*100).toFixed(2) + "%" : "—";
      qs("#cmp-jaccard").textContent = jaccardTopK(leftRows.slice(0,k), rightRows.slice(0,k)).toFixed(3);

      // CSV
      const leftCsv = buildCSV(leftRows);
      const rightCsv = buildCSV(rightRows);
      const dlL = qs("#cmp-dl-left"), dlR = qs("#cmp-dl-right");
      dlL.disabled = false; dlR.disabled = false;
      dlL.onclick = ()=> download("compare_yours.csv", leftCsv);
      dlR.onclick = ()=> download("compare_arcface.csv", rightCsv);

      // Clear debug box
      debugBox.textContent = "";
      debugBox.classList.add("hidden");
      toast("Compare done.");
    }catch(err){
      console.error("Compare failed:", err);
      // Show deep diagnostics if server provided them
      const dbg = err?._debug || {};
      const msg = [`Compare failed: ${err.message}`];
      if (dbg.url)    msg.push(`URL: ${dbg.url}`);
      if (dbg.status) msg.push(`Status: ${dbg.status}`);
      if (dbg.body)   msg.push(`Body:\n${dbg.body}`);
      debugBox.textContent = msg.join("\n");
      if (qs("#cmp-debug-toggle").checked) debugBox.classList.remove("hidden");
      toast(err.message);
    }finally{
      spin.classList.add("hidden");
      refreshCompareBtn();
    }
  });

  // Toggle debug + JSON
  qs("#cmp-json-left-toggle").addEventListener("change", e=> qs("#cmp-json-left").classList.toggle("hidden", !e.target.checked));
  qs("#cmp-json-right-toggle").addEventListener("change", e=> qs("#cmp-json-right").classList.toggle("hidden", !e.target.checked));
  qs("#cmp-debug-toggle").addEventListener("change", e=> qs("#cmp-debug").classList.toggle("hidden", !e.target.checked));

  /* ------------------ Settings save ------------------ */
  qs("#btn-save-config").addEventListener("click", ()=>{
    state.endpoints.identify = qs("#ep-identify").value.trim();
    state.endpoints.verify   = qs("#ep-verify").value.trim();
    state.endpoints.arcface  = qs("#ep-arcface").value.trim();
    localStorage.setItem("ep-identify", state.endpoints.identify);
    localStorage.setItem("ep-verify",   state.endpoints.verify);
    localStorage.setItem("ep-arcface",  state.endpoints.arcface);
    toast("Saved!");
  });
})();
