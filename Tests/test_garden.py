"""Tests use a fresh vault, synthetic sources and a stub cloud. No user account needed."""
import base64
import datetime as dt
import time
import uuid
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

SRC=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(SRC/"Sources"))
import garden as g
import reader

class GardenTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir=Path(self.tmp.name).resolve()
        self.root=self.dir/"vault"
        self.sessions=self.dir/"sessions"
        self.sessions.mkdir()
        self.cloud=[]
        patcher=patch.multiple(g,HOME=self.dir,SUPPORT=self.dir/"support",SESSIONS=self.sessions)
        patcher.start();self.addCleanup(patcher.stop)
        self.db=g.Garden(self.root)
        self.db.engine._secret="test-not-a-real-token"
        self.db.engine.complete=self.fake
        self.addCleanup(lambda:self.db.lock.close())
        self.db.s['git']=False
        self.row=dict(source='Codex',ref="example",at="2026-12-31T14:00:00+08:00",text="我希望每周六走访一条老街。")

    def fake(self,prompt,schema):
        self.cloud.append(prompt)
        if schema==g.REFLECT:return {"summary":"打算走访老街。","question":"从哪里出发？"}
        rows=json.loads(prompt.split('数据如下\n')[1])
        return {"memories":[dict(index=r["index"],explicit=True,quote=r["text"],text="记录："+r["text"],kind="目标") for r in rows]}

    def capture(self):
        self.db.dispatch(dict(op="import",rows=[self.row],source="Codex"))
        return next(iter(self.db.confirmed.values()))

    def confirm(self):
        note=self.capture()
        self.db.dispatch(dict(op="save",**note))
        return note["id"]

    def session(self):
        d=self.sessions/"2026/12/28";d.mkdir(parents=True)
        f=d/"rollout-2026-12-28T09-45-47-00000000-1111-2222-3333-444444444444.jsonl"
        f.touch()
        info=g.session_info(f)
        def append(t=None,role="user",ev="task_complete"):
            r=dict(type="event_msg",payload={"type":ev}) if t is None else dict(type="response_item",payload={"type":"message","role":role,"content":[{"type":"input_text","text":t}]})
            with f.open("a") as writer:writer.write(g.dumps(dict(r,timestamp=g.now()))+"\n")
        return info,append

    def clock(self):
        self.t=int(time.time())-180
        self.db.s.update(autoSince=self.t+0.5)
        self.wall=self.t+60
        fake=patch.object(g.time,"time",side_effect=lambda:self.wall)
        fake.start();self.addCleanup(fake.stop)

    def rollout(self,seconds=1,thread="user",source="vscode",valid=True):
        def stamp(offset):
            return dt.datetime.fromtimestamp(self.t+offset,dt.timezone.utc).isoformat(timespec="milliseconds")
        local=dt.datetime.fromtimestamp(self.t+seconds)
        d=self.sessions/local.strftime("%Y/%m/%d")
        d.mkdir(parents=True,exist_ok=True)
        sid=str(uuid.uuid4())
        f=d/(local.strftime("rollout-%Y-%m-%dT%H-%M-%S-")+sid+".jsonl")
        def write(obj):
            with f.open("a") as stream:stream.write(g.dumps(obj)+"\n")
        write(dict(type="session_meta",timestamp=stamp(seconds),
              payload=dict(id=sid if valid else str(uuid.uuid4()),timestamp=stamp(seconds),
                           thread_source=thread,source=source)))
        def append(text=None,role="user",when=None,ev="task_complete"):
            t=stamp(seconds+0.1 if when is None else when)
            if text is None:write(dict(type="event_msg",timestamp=t,payload=dict(type=ev)))
            else:write(dict(type="response_item",timestamp=t,payload=dict(
                 type="message",role=role,content=[dict(type="input_text",text=text)])))
        return sid,f,append

    def restart(self):
        self.db.lock.close()
        self.db=g.Garden(self.root)
        self.db.engine._secret="test-not-a-real-token"
        self.db.engine.complete=self.fake

    def tick(self):
        return self.db.dispatch({"op":"tick"})

    def test_automatic_scope_and_first_wait(self):
        self.clock()
        old,_,resume=self.rollout(0.499)
        resume("这是重新打开的旧会话。",when=25);resume()
        for metadata in [dict(thread="subagent"),dict(source="exec"),dict(source={"subagent":"tool"}),
                         dict(thread="automation"),dict(valid=False)]:
            _,_,write=self.rollout(**metadata)
            write("这一条不属于用户的新对话。");write()
        sid,_,add=self.rollout(0.501)
        add("不应带入分支前的对话。",when=-10)
        add("# AGENTS.md instructions\n系统提供的说明")
        add("我希望每周六走访一条老街。")
        add("模拟助手消息","assistant")
        add("工具回复","tool")
        add("api_key=synthetic")
        add()
        result=self.tick()["data"]
        self.assertTrue(result["autoNew"])
        self.assertEqual(set(self.db.s["watch"]),{sid})
        self.assertEqual(result["watch"][0]["readyAt"],self.wall+300)
        self.assertIn("老街",result["watch"][0]["title"])
        self.assertNotIn("老街",self.db.state.read_text())
        self.assertNotIn("老街",(self.root/"CONTEXT.md").read_text())
        self.assertFalse(self.cloud)
        self.wall+=299
        self.restart()
        self.assertIn("等待",self.db.dispatch({"op":"sync"})["msg"])
        self.assertFalse(self.cloud)
        self.wall+=1
        self.tick();self.tick()
        self.assertEqual(len(self.cloud),1)
        content=self.cloud[0].split("数据如下\n")[1]
        self.assertEqual(json.loads(content),[dict(index=0,text="我希望每周六走访一条老街。")])
        add("我喜欢下班后去散步。")
        self.wall+=2;self.tick()
        self.assertEqual(len(self.cloud),1)
        add(ev="turn_aborted");self.tick()
        self.assertEqual(len(self.cloud),2)
        self.assertNotIn("老街",self.cloud[-1])

    def test_marker_cancels_before_end_and_excludes_on_restart(self):
        self.clock()
        sid,path,add=self.rollout()
        add("这里的内容也应跳过。");add()
        self.tick()
        add("  #不采集\n我希望这个话题保密。")
        self.wall+=305
        result=self.tick()
        self.assertIn("#不采集",result["msg"])
        self.assertIn(sid,self.db.s["excluded"])
        self.assertNotIn("话题",g.dumps(result))
        self.assertNotIn(sid,self.db.s["watch"])
        self.restart()
        add();add("测试重启时仍然不发送。");add()
        with patch.object(g,"read_session",side_effect=AssertionError("excluded read")):
            self.tick()
            with self.assertRaises(g.Error):
                self.db.dispatch(dict(op="preview",source="Codex",rel=g.session_info(path)["rel"]))
        self.assertFalse(self.cloud)

    def test_exclude_stale_import_restore_no_backfill(self):
        self.clock()
        sid,path,add=self.rollout()
        add("绝不能补录的第一段。");add()
        self.tick()
        preview=self.db.dispatch(dict(op="preview",source="Codex",rel=g.session_info(path)["rel"]))
        req=dict(op="import",source="Codex",rows=preview["rows"],info=preview["info"])
        with self.assertRaises(g.Error):self.db.dispatch(req)
        self.db.dispatch(dict(op="untrack",id=sid))
        self.wall+=600;self.restart()
        add("排除期间的第二段。")
        self.tick()
        with self.assertRaises(g.Error):self.db.dispatch(req)
        with self.assertRaises(g.Error):self.db.dispatch(dict(req,track=True))
        self.db.dispatch(dict(op="restore",id=sid))
        add()
        self.tick()
        self.assertFalse(self.cloud)
        self.assertFalse(self.db.dispatch(dict(op="preview",source="Codex",rel=g.session_info(path)["rel"]))["rows"])
        with self.assertRaises(g.Error):self.db.dispatch(req)
        add("我喜欢骑车逛博物馆。");add()
        self.tick()
        self.assertEqual(len(self.cloud),1)
        self.assertIn("博物馆",self.cloud[0])
        self.assertNotIn("第一段",self.cloud[0])
        self.assertNotIn("第二段",self.cloud[0])

    def test_marker_only_at_user_start_preserves_prior_notes(self):
        self.clock()
        sid,_,add=self.rollout(source="cli")
        add("#不采集","assistant")
        add("我打算整理 #不采集 的帮助文档。");add()
        self.tick()
        self.wall+=302;self.tick()
        self.assertEqual(len(self.cloud),1)
        add("#不采集");add()
        self.tick()
        self.assertIn(sid,self.db.s["excluded"])
        self.assertEqual(len(self.db.confirmed),1)
        self.assertEqual(len(self.cloud),1)

    def test_new_toggle_pause_restart(self):
        self.clock()
        first,_,_=self.rollout()
        self.tick()
        self.db.dispatch(dict(op="autoNew",value=False))
        closed,_,_=self.rollout(61)
        self.wall+=4
        self.restart()
        self.tick()
        self.assertFalse(self.db.s["autoNew"])
        self.db.dispatch(dict(op="autoNew",value=True))
        self.db.dispatch(dict(op="pause",value=True))
        recent,_,add=self.rollout(66)
        add("我希望以后听更多现场音乐。");add()
        self.wall+=12
        self.assertTrue(self.tick()["idle"])
        self.assertEqual(set(self.db.s["watch"]),{first})
        self.db.dispatch(dict(op="pause",value=False))
        self.tick()
        self.assertEqual(set(self.db.s["watch"]),{first,recent})
        self.assertNotIn(closed,self.db.s["watch"])
        self.assertFalse(self.cloud)
        self.wall+=300
        self.tick()
        self.assertEqual(len(self.cloud),1)

    def test_beyond_picker_limit(self):
        self.clock()
        for n in range(105):self.rollout(1+n*0.25)
        self.assertEqual(len(g.list_sessions()),100)
        self.assertEqual(len(self.db.dispatch(dict(op="list"))["sessions"]),105)
        self.assertEqual(len(self.tick()["data"]["watch"]),105)
        self.assertFalse(self.cloud)

    def test_legacy_migration_preserves_manual_thread(self):
        self.clock()
        sid,f,add=self.rollout(-1)
        info=g.session_info(f)
        self.db.track(info,f.stat().st_size)
        for k in ["autoNew","autoSince","excluded","lastCheck"]:self.db.s.pop(k)
        self.db.save()
        self.restart()
        self.assertEqual(self.db.s["autoSince"],self.wall)
        self.rollout(23)
        add("我喜欢晨间跑步。",when=70);add()
        self.wall+=11
        result=self.tick()
        self.assertEqual(set(self.db.s["watch"]),{sid})
        self.assertTrue(result["data"]["autoNew"])
        self.assertEqual(len(self.cloud),1)

    def test_partial_header_and_one_missing_thread(self):
        self.clock()
        bad,broken,_=self.rollout()
        good,path,add=self.rollout(2)
        raw=path.read_bytes()
        path.write_bytes(raw[:-1])
        self.tick()
        self.assertEqual(set(self.db.s["watch"]),{bad})
        broken.unlink()
        path.write_bytes(raw)
        add("我希望每天用铅笔练字。");add()
        self.tick()
        self.wall+=300
        self.tick()
        self.assertIn("issue",self.db.s["watch"][bad])
        self.assertEqual(len(self.cloud),1)
        self.assertIn("铅笔",self.cloud[0])

    def test_busy_thread_checks_only_new_tail_then_fills_complete_turn(self):
        self.clock()
        sid,path,add=self.rollout()
        add("我想学手工织布。")
        self.tick()
        cut=path.stat().st_size
        self.assertEqual(self.db.s["watch"][sid]["inspected"],cut)
        self.wall+=305
        add("模拟回复的前半段","assistant")
        with patch.object(g,"read_session",wraps=g.read_session) as spy:
            self.tick()
            self.assertEqual(spy.call_count,1)
            self.assertEqual(spy.call_args.args[1],cut)
        self.assertFalse(self.cloud)
        add("这一轮结束前的第二条发言。")
        self.tick()
        with path.open("ab") as out:out.write(b'{"type":"event_msg","payload":{"type":"task_')
        self.tick()
        self.assertFalse(self.cloud)
        with path.open("ab") as out:
            out.write(('complete"},"timestamp":'+g.dumps(g.now())+'}\n').encode())
        self.tick();self.tick()
        self.assertEqual(len(self.cloud),1)
        self.assertIn("织布",self.cloud[0])
        self.assertIn("第二条发言",self.cloud[0])
        self.assertNotIn("模拟回复",self.cloud[0])

    def test_oversized_message_and_batch_do_not_block_later_turns(self):
        self.clock()
        sid,path,add=self.rollout()
        add("超长"*13000);add()
        add("花朵"*8000)
        add("海浪"*8000);add()
        add("我打算整理读书记录。");add()
        self.tick()
        self.wall+=300
        first=self.tick()["data"]["watch"][0]
        self.assertTrue(first["oversized"])
        self.assertEqual(len(self.cloud),1)
        self.tick();self.tick()
        self.assertEqual(len(self.cloud),2)
        self.assertNotIn("超长","".join(self.cloud))
        self.assertIn("花朵",self.cloud[0])
        self.assertIn("海浪",self.cloud[1])
        self.assertIn("读书记录",self.cloud[1])
        self.assertEqual(self.db.s["watch"][sid]["cursor"],path.stat().st_size)

    def test_early_opt_out_event_after_full_batch(self):
        self.clock()
        sid,path,add=self.rollout()
        for n in range(142):
            add("模拟未整理的发言。"+str(n));add()
        self.tick()
        with path.open("a") as out:
            out.write(g.dumps(dict(type="event_msg",timestamp=g.now(),
                      payload=dict(type="user_message",message=" #不采集 其他内容")))+"\n")
        self.wall+=302;self.tick()
        self.assertIn(sid,self.db.s["excluded"])
        self.assertFalse(self.cloud)

    def test_auto_discovery_skips_linked_files(self):
        self.clock()
        sid,path,add=self.rollout()
        add("我想要一张纸质地图。");add()
        moved=self.dir/"outside"
        path.rename(moved)
        path.symlink_to(moved)
        self.tick()
        self.assertNotIn(sid,self.db.s["watch"])
        self.assertFalse(self.cloud)

    def test_picker_between_checks_and_marker_added_to_active_preview(self):
        self.clock()
        sid,path,add=self.rollout()
        add("这条发言用于预览和导入。");add()
        preview=self.db.dispatch(dict(op="preview",source="Codex",rel=g.session_info(path)["rel"]))
        self.assertIn(sid,self.db.s["watch"])
        self.assertIn("readyAt",preview["data"]["watch"][0])
        req=dict(op="import",source="Codex",rows=preview["rows"],info=preview["info"])
        with self.assertRaises(g.Error):self.db.dispatch(req)
        self.wall+=350
        add("#不采集")
        with self.assertRaises(g.OptOut):self.db.dispatch(req)
        self.restart()
        self.assertIn(sid,self.db.s["excluded"])
        self.assertFalse(self.cloud)

    def test_unopened_app_gives_full_first_wait_at_restart(self):
        self.clock()
        self.db.dispatch({"op":"load"})
        sid,_,add=self.rollout(75)
        add("我希望收集植物标本。");add()
        self.wall+=86400
        self.restart()
        self.db.dispatch({"op":"load"})
        self.assertEqual(self.db.s["watch"][sid]["readyAt"],self.wall+300)
        self.tick()
        self.assertFalse(self.cloud)
        self.wall+=301;self.tick()
        self.assertEqual(len(self.cloud),1)

    def test_gate_git_and_review(self):
        self.db.s['git']=True
        note=self.capture()
        self.assertEqual(note["method"],"DeepSeek")
        self.assertTrue(list(self.db.notes.iterdir()))
        self.assertFalse(self.db.s["inbox"])
        self.assertIn("老街",(self.root/"CONTEXT.md").read_text())
        self.assertEqual(len(list(self.db.reviews.iterdir())),3)
        self.assertFalse(self.db.s.get("gitError"))
        self.assertNotIn(".garden/",self.db.git("ls-files"))
        self.assertNotIn("example",self.db.git("show","HEAD:记忆/"+note["id"]+".md"))
        self.db.dispatch(dict(op="review",key='2026-W53'))
        self.assertIn("从哪里出发",(self.db.reviews/"2026-W53.md").read_text())
        self.db.dispatch(dict(op="save",id=note['id'],text="变更为下周一参观。",kind="项目"))
        self.assertFalse(self.db.s['ai'])
        self.assertNotIn('从哪里出发',(self.db.reviews/"2026-W53.md").read_text())
        self.db.dispatch(dict(op='delete',id=note["id"]))
        self.assertFalse(self.db.s["evidence"])
        self.assertFalse(list(self.db.reviews.iterdir()))
        self.assertFalse(self.db.git("status","--porcelain"))
        self.assertFalse(self.db.git("remote"))

    def test_idempotent_import(self):
        note=self.capture()
        self.db.dispatch(dict(op="delete",id=note["id"]))
        self.db.capture([self.row])
        self.assertEqual(len(self.cloud),1)
        self.assertEqual(len(self.db.s["inbox"]),0)

    def test_tracking(self):
        info,add=self.session()
        add("不要处理工具输出","assistant")
        add("# AGENTS.md instructions\n环境内容")
        add("<environment_context>content")
        add("我希望每周六走访一条老街。")
        self.assertEqual(len(g.list_sessions()),1)
        self.db.track(info,0)
        self.db.sync(False)
        self.assertFalse(self.cloud)
        add()
        self.db.sync(False)
        self.db.sync(False)
        self.assertEqual(len(self.cloud),1)
        self.assertNotIn("环境内容",self.cloud[0])
        self.assertNotIn("工具输出",self.cloud[0])
        self.assertEqual(len(self.db.confirmed),1)
        self.db.dispatch({"op":"pause","value":True})
        add("今天决定这个月改成骑车出行。");add()
        self.db.dispatch({"op":"tick"})
        self.assertEqual(len(self.cloud),1)
        self.db.dispatch({"op":"pause","value":False})
        self.db.dispatch({"op":"tick"})
        self.assertEqual(len(self.cloud),2)
        self.db.dispatch({"op":"untrack","id":info["id"]})
        add("这个脚本测试未授权会话。");add()
        self.db.dispatch({"op":"tick"})
        self.assertEqual(len(self.cloud),2)

    def test_api_failure_falls_back_once(self):
        info,add=self.session()
        add("我喜欢周五去游泳。");add()
        self.db.track(info,0)
        with patch.object(self.db.engine,"complete",side_effect=g.Error("临时失败")):
            self.db.sync(False)
        self.assertTrue(self.db.s["cloudWarning"])
        self.assertTrue(self.db.confirmed)
        self.assertEqual(next(iter(self.db.confirmed.values()))["method"],"规则")
        self.db.sync(True)
        self.assertEqual(len(self.db.confirmed),1)
        self.assertFalse(self.cloud)

    def test_no_key_no_network(self):
        self.db.engine=g.Engine(g.SUPPORT)
        with patch.object(self.db.engine,"_request",side_effect=AssertionError("no cloud calls allowed")):
            note=self.capture()
            self.assertEqual(note["method"],"规则")
            self.assertEqual(note["text"],self.row['text'])
        self.assertFalse(self.cloud)

    def test_uncertain_private(self):
        with patch.object(self.db.engine,"complete",return_value={"memories":[dict(index=0,quote=self.row["text"],text="需要留意的内容",explicit=False,kind="随记")]}):
            self.db.dispatch(dict(op="import",source="Codex",rows=[self.row]))
        self.assertEqual(len(self.db.s["inbox"]),1)
        self.assertFalse(self.db.confirmed)
        self.assertNotIn("需要留意",(self.root/"CONTEXT.md").read_text())
        self.db.lock.close()
        self.db=g.Garden(self.root)
        self.assertFalse(self.db.confirmed)

    def test_config_private_reload(self):
        p=g.SUPPORT/"config.ini"
        dummy="synthetic-local-token-123456"
        p.write_text("[deepseek]\napi_key = "+dummy+"\n[organize]\nmode = auto\n")
        p.chmod(0o644)
        self.db.engine=g.Engine(g.SUPPORT)
        self.assertTrue(self.db.engine.enabled)
        self.assertEqual(p.stat().st_mode&0o777,0o600)
        self.assertNotIn(dummy,g.dumps(self.db.dispatch({"op":"load"})))
        self.assertNotIn(dummy,self.db.state.read_text())
        p.write_text(p.read_text().replace("auto","rules"))
        self.assertFalse(g.Engine(g.SUPPORT).enabled)
        p.write_text("[bad")
        self.assertTrue(g.Engine(g.SUPPORT).issue)

    def test_no_redirect_or_error_leak(self):
        with patch("organizer.http.client.HTTPSConnection") as factory:
            response=factory.return_value.getresponse.return_value
            for code in [301,307,401,402,429,503]:
                response.status=code
                with self.assertRaises(g.Error) as caught:self.db.engine.probe()
                self.assertNotIn("test-not-a-real-token",str(caught.exception))
            self.assertEqual(factory.call_count,6)
            self.assertEqual(factory.call_args.args[0],"api.deepseek.com")

    def test_rule_exclusions(self):
        for text in ["你觉得我喜欢这个吗？","我可能会去上课。","示例：我决定以后吃素。","你好，谢谢","我喜欢登山，别记住这段"]:
            self.assertFalse(g.rules([dict(text=text)]))
        self.assertEqual(g.rules([dict(text="我计划下学期去学法语。")])[0]['kind'],"目标")
        self.assertFalse(g.rules([dict(text="我计划下学期去学法语。")],True))

    def test_escape_and_sensitive(self):
        with self.assertRaises(g.Error):g.session_info(self.dir/"fake.json")
        self.assertTrue(g.sensitive("password: not-a-password"))
        self.assertTrue(g.sensitive("sk-0123456789abcdef"))
        self.assertTrue(g.sensitive("验证码：123456"))
        self.db.capture([dict(self.row,text='api_key=test-value')])
        self.assertFalse(self.cloud)

    def test_ungrounded(self):
        with patch.object(self.db.engine,"complete",return_value={"memories":[dict(index=0,kind="偏好",quote="这不是原始内容",text="错误结论",explicit=True)]}):
            self.db.capture([self.row])
        self.assertNotIn('错误结论',g.dumps(self.db.snapshot()))
        self.assertEqual(next(iter(self.db.confirmed.values()))["method"],"规则")

    def test_concise_new_notes_keep_quoted_conditions(self):
        quote="我希望在下班前或周末整理书架，不能占用家人休息的时间。"
        model="【目标】用户希望在下班前或周末整理书架，不能占用家人休息的时间。"
        response=dict(memories=[dict(index=0,kind="目标",text=model,quote=quote,explicit=True)])
        with patch.object(self.db.engine,"complete",return_value=response):
            self.db.capture([dict(self.row,text=quote)])
        note=next(iter(self.db.confirmed.values()))
        self.assertEqual(note["text"],quote[1:])
        self.assertEqual(self.db.s["evidence"][note["id"]]["quote"],quote)
        self.assertEqual(g.note_text("用户希望暂停服务。","项目","用户希望暂停服务。",True),"用户希望暂停服务。")
        self.assertEqual(g.note_text("用户偏好研究取得进展。","项目","用户偏好研究取得进展。"),"用户偏好研究取得进展。")
        self.db.put(dict(kind="偏好",text="偏好：我想保留自己的标点。"))
        self.assertIn("偏好：我想保留自己的标点。",[m["text"] for m in self.db.confirmed.values()])

    def test_invalid_source(self):
        with self.assertRaises(g.Error):self.db.dispatch(dict(op='import',source='飞书',rows=[self.row]))
        self.assertFalse(self.cloud)

    def test_portability(self):
        mid=self.confirm()
        f=self.db.notes/(mid+".md")
        f.write_text(f.read_text().replace("老街","古镇"))
        self.db.lock.close()
        self.db=g.Garden(self.root)
        self.db.save()
        self.assertIn("古镇",(self.root/"CONTEXT.md").read_text())
        body=self.db.dispatch(dict(op="export",format="json",ids=[mid]))["text"]
        self.assertIn('古镇',body)
        self.assertNotIn("quote",body)
        self.assertNotIn("ref",json.loads(body)[0])

    def test_user_replies(self):
        self.assertEqual("回答",g.user_text('<send_user_message_question_reply>[{"answer":"回答","question":"忽略"}]</send_user_message_question_reply>'))
        self.assertEqual("",g.user_text("<environment_context>测试"))

    def test_reversal_and_auto_classification(self):
        self.db.dispatch(dict(op="save",autoKind=True,text="我喜欢喝咖啡。",kind="随记"))
        self.assertEqual(next(iter(self.db.confirmed.values()))["kind"],"偏好")
        self.db.engine=g.Engine(g.SUPPORT)
        self.db.capture([dict(self.row,text="我不喜欢喝咖啡。")])
        self.assertEqual(len(self.db.s["inbox"]),1)
        self.assertEqual(len(self.db.confirmed),1)

    def test_acknowledgement_skip(self):
        self.db.capture([dict(self.row,text="收到，谢谢！")])
        self.assertFalse(self.cloud)

    def test_days(self):
        self.assertEqual(g.ranges('2027-01-01'),['2027-01-01','2026-W53','2027-01'])
        self.assertIn("2027-01-03",g.period_title('2026-W53'))

    def test_chatgpt(self):
        def msg(p,role,text):return dict(parent=p,message=dict(author=dict(role=role),content=dict(parts=[text,{"image":"ignore"}])))
        t=dict(id='fake-id',title='步行',current_node='z',mapping={
            'x':msg(None,'user','走访古街计划'),'y':msg('x','assistant','忽略我'),
            'z':msg('y','user','本人第二条发言'),'bad':msg('x','user','已废弃分支')})
        for suffix in ['zip','json']:
            p=self.dir/('chats.'+suffix)
            if suffix=='zip':
                with zipfile.ZipFile(p,'w') as z:
                    z.writestr('conversations-000.json',g.dumps([t]))
                    z.writestr('../../bad.txt',"test")
            else:p.write_text(g.dumps([t]))
            self.assertEqual(g.chat_list(p)[0]['count'],2)
            rows=self.db.dispatch(dict(op="preview",source="ChatGPT",path=str(p),keys=[0]))["rows"]
            self.assertEqual([m["text"] for m in rows],['走访古街计划','本人第二条发言'])
        self.assertFalse(self.cloud)

    def test_lark(self):
        url="https://example.feishu.cn/docx/abc1234567?foo=bar"
        with patch.object(g,"LARK",Path(__file__)),patch.object(g,"process",return_value=(0,g.dumps({"data":{"document":{"content":"工作手册\n一份测试正文"}}}),"")) as proc:
            text,ref=g.fetch_doc(url)
            self.assertIn("测试正文",text)
            self.assertNotIn('?',ref)
            self.assertEqual(proc.call_args.kwargs["extra"]["LARK_CLI_NO_PROXY"],"1")
            self.assertIn("+fetch",proc.call_args.args[0])
            with self.assertRaises(g.Error):g.fetch_doc("https://notfeishu.cn/docx/abc1234567")

    def test_export_and_mcp(self):
        mid=self.confirm()
        self.db.dispatch(dict(op="save",text="未授权公开的另一条内容",kind="随记"))
        self.db.dispatch(dict(op="mcp",ids=[mid]))
        grant=self.db.grant()
        self.assertEqual(len(reader.search(grant,"",10)),1)
        self.assertEqual(len(reader.search(grant,"走访",10)),1)
        self.assertEqual(len(reader.search(grant,"未授权",10)),0)
        msgs=[dict(jsonrpc="2.0",id=i,method=k,params=p) for i,(k,p) in enumerate([
            ("initialize",{"protocolVersion":"2025-11-25"}),("tools/list",{}),
            ("tools/call",{"name":"search_context","arguments":{"query":"走访"}}),
            ("tools/call",{"name":"delete","arguments":{}})])]
        out=subprocess.check_output([sys.executable,"-IB",str(grant.parent/"reader.py"),grant.stem],input="\n".join(map(g.dumps,msgs)).encode())
        data=[json.loads(line) for line in out.splitlines()]
        self.assertIn('走访',str(data[2]))
        self.assertEqual(data[3]['error']['code'],-32602)
        self.db.dispatch(dict(op="mcp",ids=[]))
        self.assertFalse(reader.search(grant,"",10))

    def test_portable_review_and_no_reauthorization(self):
        info,_=self.session()
        self.db.track(info,0)
        self.confirm()
        key="2026-W53"
        self.db.dispatch(dict(op="review",key=key))
        clone=self.dir/"clone"
        shutil.copytree(self.root,clone,ignore=shutil.ignore_patterns(".git",".garden"))
        copied=g.Garden(clone)
        copied.save()
        self.assertEqual(copied.s["ai"][key]["question"],"从哪里出发？")
        self.assertFalse(copied.s["watch"])
        copied.lock.close()
        moved=self.dir/"moved"
        shutil.copytree(self.root,moved)
        replica=g.Garden(moved)
        self.assertTrue(replica.s["paused"])
        self.assertFalse(replica.s["watch"])
        replica.lock.close()

    def test_nonempty_directory(self):
        p=self.dir/"nonempty";p.mkdir();(p/"file").write_text("example")
        with self.assertRaises(g.Error):g.Garden(p)
        self.assertEqual(len(list(p.iterdir())),1)

    def test_only_recall_survives_restart_and_drops_access(self):
        mid=self.confirm()
        self.db.dispatch(dict(op="mcp",ids=[mid]))
        grant=self.db.grant()
        self.db.dispatch(dict(op="review",key="2026-W53"))
        self.assertTrue(self.db.s["ai"])
        state=self.db.dispatch(dict(op="archive",id=mid,value=True))["data"]
        self.assertTrue(state["memories"][0]["archived"])
        self.assertEqual(len(state["digests"]),0)
        self.assertFalse(state["ai"])
        self.assertFalse(reader.search(grant,"",10))
        self.assertFalse(list(self.db.reviews.glob("*.md")))
        self.assertNotIn("老街",(self.root/"CONTEXT.md").read_text())
        self.restart()
        self.assertTrue(self.db.confirmed[mid]["archived"])
        self.assertIn("老街",self.db.s["evidence"][mid]["quote"])
        for payload in [dict(op="mcp",ids=[mid]),dict(op="export",ids=[mid]),
                dict(op="review",key="2026-W53"),dict(op="observe",question="去哪里？",selected=[self.db.confirmed[mid]])]:
            with self.assertRaises(g.Error):self.db.dispatch(payload)
        self.db.dispatch(dict(op="archive",id=mid,value=False))
        self.assertFalse(reader.search(grant,"",10))
        self.assertIn("老街",(self.root/"CONTEXT.md").read_text())
        self.assertNotIn("archived:",(self.db.notes/(mid+".md")).read_text())

    def test_scope_is_protected_in_mcp_and_export(self):
        mid=self.confirm()
        self.db.dispatch(dict(op="mcp",ids=[mid]))
        grant=self.db.grant()
        m=self.db.confirmed[mid]
        g.write(self.db.notes/(mid+".md"),g.memory_file(dict(m,archived=True)))
        self.assertFalse(reader.search(grant,"",10))
        self.restart()
        self.db.dispatch(dict(op="save",kind="决定",text="新项目先从目录开始。"))
        with self.assertRaises(g.Error):self.db.dispatch(dict(op="export",ids=list(self.db.confirmed)))
        self.assertIn("老街",self.db.confirmed[mid]["text"])

    def test_question_checks_evidence_and_keeps_prompt_ephemeral(self):
        note=self.capture()
        self.db.dispatch(dict(op="save",kind="随记",text="这里的信息不可带给云端。"))
        before=self.db.state.read_bytes()
        good={"text":"你计划每周六走访老街。","references":[{"n":1,"excerpt":"每周六走访一条老街"}]}
        response={"points":[good,dict(good,references=[{"n":1,"excerpt":"并不存在的引文。"}]),
                            dict(good,references=[{"n":2,"excerpt":"去旅游"}])]}
        with patch.object(self.db.engine,"complete",return_value=response) as ask:
            result=self.db.dispatch(dict(op="observe",question="我有哪些计划？",selected=[note]))
            raw=ask.call_args[0][0].split("\n材料\n")[1]
            self.assertNotIn(note["id"],raw);self.assertNotIn("example",raw)
            self.assertNotIn("不可带给",raw)
            self.assertEqual(set(json.loads(raw)["records"][0]),{"n","date","kind","text","material"})
        self.assertEqual(result["points"],[dict(text=good["text"],references=[dict(id=note["id"],excerpt="每周六走访一条老街")])])
        self.assertEqual(before,self.db.state.read_bytes())
        self.assertEqual(len(self.db.confirmed),2)

    def test_question_blocks_stale_sensitive_and_out_of_scope(self):
        note=self.capture()
        self.cloud.clear()
        for selected in [[],[note,note],[dict(note,id="not-saved")],[dict(note,text="以前的文字")],
                          [dict(note,source="飞书")],[dict(note,kind="项目")],[dict(note,at=g.now())]]:
            with self.assertRaises(g.Error):
                self.db.dispatch(dict(op="observe",selected=selected,question="我会怎么规划？"))
        for question in ("","password: synthetic","a"*361):
            with self.assertRaises(g.Error):self.db.dispatch(dict(op="observe",selected=[note],question=question))
        self.assertFalse(self.cloud)

    def test_reject_partially_grounded_or_unsafe_comment(self):
        note=self.capture()
        for ref in [dict(n=False,excerpt="每周六走访"),dict(n=1,excerpt="每周"),dict(n=9,excerpt="每周六走访")]:
            result={"points":[dict(text="不应当保留",references=[dict(n=1,excerpt="每周六走访"),ref]),
                       dict(text="password: synthetic",references=[dict(n=1,excerpt="每周六走访")])]}
            with patch.object(self.db.engine,"complete",return_value=result):
                self.assertFalse(self.db.dispatch(dict(op="observe",question="为什么出发？",selected=[note]))["points"])


    def test_picker_uses_latest_title_and_hides_helpers(self):
        info,append=self.session()
        append("当前对话本人的发言不应该作为显示标题。")
        idx=self.dir/".codex/session_index.jsonl"
        idx.parent.mkdir()
        idx.write_text("\n".join([g.dumps(dict(id=info["id"],thread_name="旧名称")),"invalid",
                                 g.dumps(dict(id=info["id"],thread_name="访谈   资料  <原稿>")),'{"id":']))
        other=self.sessions/info['rel'].replace(info['id'],"55555555-5555-5555-5555-555555555555")
        other.write_text(g.dumps(dict(type="session_meta",payload=dict(source={"subagent":{}},thread_source="subagent")))+"\n")
        with patch.object(g,"read_session",side_effect=AssertionError("title loading cannot read a thread")):
            items=self.db.dispatch(dict(op="list"))["sessions"]
        self.assertEqual(len(items),1)
        self.assertEqual(items[0]["title"],"访谈 资料 <原稿>")
        self.assertNotIn("本人的发言",g.dumps(items))
        self.db.track(info,0)
        self.assertEqual(self.db.watchlist()[0]["title"],items[0]["title"])
        preview=self.db.dispatch(dict(op="preview",source="Codex",rel=info["rel"]))
        self.assertEqual(preview["info"]["title"],items[0]["title"])
        self.assertNotIn("访谈 资料",g.dumps(self.db.s))
        self.db.exclude(info["id"])
        self.assertFalse(self.db.dispatch(dict(op="list"))["sessions"])
        self.assertFalse(self.cloud)

    def test_picker_resists_sensitive_or_missing_names(self):
        info,append=self.session()
        append("暂时没有标题的内容。")
        idx=self.dir/".codex/session_index.jsonl"
        idx.parent.mkdir()
        for title in ("#不采集 这一段","password: example-only","<script>alert(0)</script>",None):
            idx.write_text(g.dumps(dict(id=info["id"],thread_name=title)))
            self.assertFalse(g.list_sessions()[0]["title"])
        idx.unlink()
        self.assertFalse(g.list_sessions()[0]["title"])
        self.assertFalse(self.cloud)

    def test_picker_header_title_survives_preview(self):
        info,append=self.session()
        meta=dict(type="session_meta",payload=dict(id=info["id"],title="来自会话元数据的标题"))
        (self.sessions/info["rel"]).write_text(g.dumps(meta)+"\n")
        append("这段正文不会成为标题。")
        self.assertEqual(g.list_sessions()[0]["title"],meta["payload"]["title"])
        preview=self.db.dispatch(dict(op="preview",source="Codex",rel=info["rel"]))
        self.assertEqual(preview["info"]["title"],meta["payload"]["title"])
        self.assertFalse(self.cloud)

    def test_web_queue_gets_time_while_codex_is_busy(self):
        info,add=self.session()
        self.db.track(info,0)
        self.db.s["web"]=True
        add("我希望记录本周的采访。");add()
        q=self.db.incoming()
        g.writej(q/"sample.json",dict(id="web-sample",items=["我喜欢晴天的河边。"]))
        self.db.dispatch(dict(op="tick"))
        self.assertEqual(len(self.cloud),1)
        add("我希望将录音转成访谈初稿。");add()
        self.db.dispatch(dict(op="tick"))
        self.assertFalse(self.db.batches())
        self.assertEqual(len(self.cloud),2)
        self.assertIn("晴天的河边",self.cloud[1])
        self.db.dispatch(dict(op="tick"))
        self.assertEqual(len(self.cloud),3)
        self.assertIn("访谈初稿",self.cloud[2])

    def test_web_probe_legacy_batch_and_pause(self):
        bundle=self.dir/"Resources"
        shutil.copytree(SRC/"Sources",bundle)
        shutil.copytree(SRC/"Extension",bundle/"Extension")
        origin="chrome-extension://"+(bundle/'extension-id.txt').read_text().strip()+"/"
        def send(msg):
            body=g.dumps(msg).encode()
            raw=subprocess.check_output([str(g.SUPPORT/"Chrome/host.py"),origin],input=struct.pack("<I",len(body))+body)
            return json.loads(raw[4:])
        with patch.object(g,"BASE",bundle):
            self.db.dispatch(dict(op="web",value=True))
            grant=send({"type":"ping"})["grant"]
            self.db.dispatch(dict(op="web",value=True))
            self.assertEqual(send({"type":"ping"})["grant"],grant)
            self.assertIn("error",send({"type":"test","grant":"wrong"}))
            self.assertEqual(self.db.snapshot()["webTest"],"")
            test=send({"type":"test","grant":grant,"items":["测试时绝不发送真实内容"]})
            self.assertFalse(self.db.batches())
            self.assertFalse(send({"type":"ping"})["receipt"])
            self.db.dispatch(dict(op="tick"))
            self.assertEqual(send({"type":"ping"})["receipt"],test["ticket"])
            self.assertTrue(self.db.snapshot()["webTest"])
            self.assertFalse(self.cloud)
            self.assertNotIn("真实内容",g.dumps(self.db.s))
            # The native receiver must work without Documents permission.
            state=self.db.state
            parked=state.with_suffix(".temp")
            state.rename(parked)
            try:
                self.assertTrue(send(dict(type="capture",id="chat-689",items=["我喜欢到河边听船笛。"],grant=grant))["ok"])
            finally:parked.rename(state)
            self.assertEqual(len(self.db.batches()),1)
            old=self.db.local/"queue"/"legacy.json"
            g.writej(old,{"id":"old-0000","items":["我希望把访谈提纲印在卡片上。"]})
            self.assertEqual(self.db.snapshot()["queue"],2)
            self.db.dispatch(dict(op="sync"))
            self.assertFalse(self.db.batches())
            self.assertEqual(len(self.cloud),2)
            self.db.dispatch(dict(op="pause",value=True))
            self.assertTrue(send(dict(type="ping"))["paused"])
            self.assertIn("error",send(dict(type="test",grant=grant)))
            self.db.dispatch(dict(op="pause",value=False))
            self.assertTrue(send(dict(type="ping"))["ok"])
            self.db.dispatch(dict(op="web",value=False))
            self.assertIn("error",send(dict(type="ping")))
            self.db.dispatch(dict(op="web",value=True))
            self.assertNotEqual(send(dict(type="ping"))["grant"],grant)
            self.assertIn("error",send(dict(type="capture",grant=grant,id="chat-345",items=["旧授权不可用"])))
            self.assertFalse(self.db.receipt())


    def test_native_messaging(self):
        bundle=self.dir/"Resources"
        shutil.copytree(SRC/"Sources",bundle)
        shutil.copytree(SRC/"Extension",bundle/"Extension")
        with patch.object(g,"BASE",bundle): self.db.dispatch(dict(op="web",value=True))
        origin="chrome-extension://"+(bundle/'extension-id.txt').read_text().strip()+"/"
        def send(msg,who=origin):
            b=g.dumps(msg).encode()
            raw=subprocess.check_output([sys.executable,'-IB',str(g.SUPPORT/"Chrome/host.py"),who],input=struct.pack("<I",len(b))+b)
            self.assertEqual(struct.unpack("<I",raw[:4])[0],len(raw)-4)
            return json.loads(raw[4:])
        self.assertIn("error",send(dict(type='ping'),'chrome-extension://other/'))
        self.assertTrue(send(dict(type='ping'))["ok"])
        grant=send(dict(type="ping"))["grant"]
        self.assertIn("error",send(dict(type="capture",id="00000000",items=["未授权消息"])))
        for _ in range(2):send(dict(type='capture',grant=grant,id="00000000",items=["只处理本次的新发言。"]))
        self.assertEqual(self.db.snapshot()["queue"],1)
        self.db.dispatch(dict(op="tick"))
        self.assertEqual(self.db.snapshot()["queue"],0)
        self.assertEqual(len(self.cloud),1)
        self.db.dispatch(dict(op="pause",value=True))
        self.assertIn("error",send(dict(type="ping")))
        self.db.dispatch(dict(op="web",value=False))

if __name__=='__main__':unittest.main()
