#!/usr/bin/python3 -I
"""One Chrome native message. The host only touches its Application Support directory."""
from pathlib import Path
import hashlib,json,os,re,secrets,struct,sys,tempfile

def read(p):
    if p.is_symlink():raise ValueError()
    return json.loads(p.read_text())

def put(path,data):
    if path.is_symlink():raise ValueError()
    with tempfile.NamedTemporaryFile("w",encoding="utf-8",dir=path.parent,delete=False) as f:
        f.write(data)
    try:os.replace(f.name,path)
    finally:Path(f.name).unlink(missing_ok=True)

def handle():
    os.umask(0o077)
    base=Path(__file__).resolve().parent
    cfg=read(base/"connection.json")
    if len(sys.argv)<2 or sys.argv[1]!="chrome-extension://"+cfg["id"]+"/":
        return {"error":"未授权的扩展。"}
    size,=struct.unpack("<I",sys.stdin.buffer.read(4))
    if size>220000:return {"error":"内容太长，请拆分。"}
    raw=sys.stdin.buffer.read(size)
    if len(raw)!=size:return {"error":"消息未接收完整，请重试。"}
    msg=json.loads(raw)
    if cfg.get("protocol")!=2 or not cfg.get("grant"):
        return {"error":"请在花园的「来源」中更新扩展文件。"}
    if cfg.get("paused",True):
        return {"paused":True,"error":"花园已暂停，请在「来源」恢复采集。"}
    # Chrome may not have permission for Documents. Only the main app ever
    # reads the vault, its state file or the user's DeepSeek configuration.
    q=base/("Inbox-"+hashlib.sha256(cfg["root"].encode()).hexdigest())
    if q.is_symlink():return {"error":"队列路径无效。"}
    q.mkdir(mode=0o700,exist_ok=True)
    if msg.get("type")=="ping":
        receipt=""
        try:receipt=read(q/"receipt").get("ticket","")
        except (OSError,ValueError,AttributeError):pass
        return {"ok":True,"grant":cfg["grant"],"receipt":receipt,"protocol":2}
    if msg.get("grant")!=cfg.get("grant"):
        return {"error":"授权已撤销，请停止并重新选择对话。"}
    if msg.get("type")=="test":
        # A random marker is the only payload. It can never enter extraction.
        ticket=secrets.token_hex(12)
        put(q/"check",ticket)
        return {"ok":True,"ticket":ticket}
    key=msg.get("id")
    if msg.get("type")!="capture" or not isinstance(key,str) or not re.fullmatch(r"[a-zA-Z0-9_-]{8,120}",key):
        return {"error":"无效的对话。"}
    rows=msg.get("items")
    if (not isinstance(rows,list) or not 1<=len(rows)<=140 or
        not all(isinstance(t,str) and t.strip() for t in rows) or sum(map(len,rows))>24000):
        return {"error":"请缩小选区，每批最多 140 条或 24,000 字。"}
    data=json.dumps({"id":key,"items":rows},ensure_ascii=False)
    target=q/(hashlib.sha256(data.encode()).hexdigest()+".json")
    if not target.exists():
        if len(list(q.glob("*.json")))>=100:return {"error":"队列已满，请打开花园同步。"}
        put(target,data)
    return {"ok":True,"queued":len(rows)}

try:reply=handle()
except PermissionError:reply={"error":"接收端没有队列的读写权限，请在花园里更新扩展文件。"}
except Exception:reply={"error":"未连接，请在花园的「来源」里更新扩展文件。"}
payload=json.dumps(reply).encode()
sys.stdout.buffer.write(struct.pack("<I",len(payload))+payload)
sys.stdout.buffer.flush()
