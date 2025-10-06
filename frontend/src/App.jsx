// client/src/App.js
import React, { useRef, useState } from "react";
import axios from "axios";

function App() {
  const fileRef = useRef();
  const [preview, setPreview] = useState(null);
  const [results, setResults] = useState([]);
  const [k, setK] = useState(4);
  const [loading, setLoading] = useState(false);

  const onFileChange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    setPreview({ file: f, url });
    setResults([]);
  };

  const handleUpload = async () => {
    if (!preview?.file) return alert("Chọn ảnh trước");
    setLoading(true);
    const fd = new FormData();
    fd.append("image", preview.file);
    fd.append("k", String(k));
    try {
      const r = await axios.post("http://localhost:5000/upload", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setResults(r.data.outputs || []);
    } catch (err) {
      alert("Lỗi upload: " + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  // Client-side quick RGB split preview using canvas (no server)
  const previewOnClient = () => {
    if (!preview) return;
    const img = new Image();
    img.src = preview.url;
    img.onload = () => {
      const w = img.width, h = img.height;
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const id = ctx.getImageData(0,0,w,h);
      // create 3 canvases
      ["R","G","B"].forEach((ch, idx) => {
        const out = document.getElementById("client-" + ch);
        out.width = w; out.height = h;
        const outCtx = out.getContext("2d");
        const newId = outCtx.createImageData(w,h);
        for (let i = 0; i < w*h; i++) {
          const r = id.data[i*4+0];
          const g = id.data[i*4+1];
          const b = id.data[i*4+2];
          newId.data[i*4+0] = idx === 0 ? r : 0;
          newId.data[i*4+1] = idx === 1 ? g : 0;
          newId.data[i*4+2] = idx === 2 ? b : 0;
          newId.data[i*4+3] = 255;
        }
        outCtx.putImageData(newId, 0, 0);
      });
    };
  };

  return (
    <div style={{ padding: 20, fontFamily: "Arial, sans-serif" }}>
      <h2>Tách màu từ ảnh màu — thử với ảnh 24-bit</h2>
      <p>Chọn ảnh (PNG/JPG), sau đó có thể preview tách RGB trên client, hoặc upload để server sinh R/G/B, C/M/Y/K và k-means.</p>

      <input type="file" accept="image/*" ref={fileRef} onChange={onFileChange} />
      <div style={{ marginTop: 10 }}>
        <button onClick={previewOnClient} disabled={!preview}>Preview RGB (client)</button>
        <button onClick={handleUpload} disabled={!preview || loading} style={{ marginLeft: 10 }}>
          {loading ? "Đang xử lý..." : "Upload & Xử lý trên server"}
        </button>
        <label style={{ marginLeft: 20 }}>
          k (k-means): <input type="number" value={k} onChange={(e)=>setK(Math.max(2, Math.min(12, Number(e.target.value)||2)))} style={{ width:60 }} />
        </label>
      </div>

      <div style={{ marginTop: 20 }}>
        {preview && (
          <>
            <h4>Ảnh gốc</h4>
            <img src={preview.url} alt="preview" style={{ maxWidth: "70%", height: "auto", border: "1px solid #ccc" }} />
          </>
        )}
      </div>

      <div style={{ marginTop: 20 }}>
        <h4>Client-side RGB preview</h4>
        <div style={{ display: "flex", gap: 10 }}>
          <div>
            <div style={{ textAlign: "center" }}>R</div>
            <canvas id="client-R" style={{ border:"1px solid #ddd", maxWidth:200 }} />
          </div>
          <div>
            <div style={{ textAlign: "center" }}>G</div>
            <canvas id="client-G" style={{ border:"1px solid #ddd", maxWidth:200 }} />
          </div>
          <div>
            <div style={{ textAlign: "center" }}>B</div>
            <canvas id="client-B" style={{ border:"1px solid #ddd", maxWidth:200 }} />
          </div>
        </div>
      </div>

      <div style={{ marginTop: 30 }}>
        <h4>Server outputs</h4>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {results.length === 0 && <div>Chưa có kết quả (upload để xử lý)</div>}
          {results.map((p, i) => (
            <div key={i} style={{ width: 220 }}>
              <div style={{ fontSize: 12, marginBottom: 6 }}>{p.split("/").pop()}</div>
              <img src={"http://localhost:5000" + p} alt={p} style={{ width: 210, height: "auto", border: "1px solid #ccc" }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default App;
