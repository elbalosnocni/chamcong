# -*- coding: utf-8 -*-
"""Giao diện cấu hình và chạy agent cho từng công ty. Đóng gói bằng build_exe.bat."""
import json, logging, os, queue, sys, threading
import tkinter as tk
from tkinter import ttk, messagebox, scrolledtext
import agent

PATH = os.path.join(agent.HERE, 'config.json')
FIELDS = [('script_url', 'URL Web App (/exec)'), ('company_id', 'Mã công ty'), ('secret', 'Khóa riêng công ty'),
          ('sql.server', 'SQL Server'), ('sql.port', 'Cổng'), ('sql.database', 'Database'), ('sql.user', 'Tài khoản SQL'),
          ('sql.password', 'Mật khẩu SQL'), ('target.table', 'Bảng log'), ('target.emp_col', 'Cột mã NV'),
          ('target.time_col', 'Cột giờ'), ('target.attno_col', 'Cột số máy'), ('target.attno_value', 'Số máy cho QR')]
DEFAULTS = {'sql.port': '1433', 'target.table': 'dbo.TC3', 'target.emp_col': 'EmpID', 'target.time_col': 'CheckTime',
            'target.attno_col': 'AttNo', 'target.attno_value': '99'}
MODES = {'Đánh dấu xóa (khuyên dùng)': 'mark_deleted', 'Xóa hẳn dòng': 'delete', 'Bỏ qua': 'ignore'}


class App:
    def __init__(s, root):
        s.root, s.q, s.stop, s.busy, s.locked = root, queue.Queue(), threading.Event(), False, []
        root.title('Agent điểm danh QR')
        try:
            with open(PATH, encoding='utf-8-sig') as f:
                s.raw = json.load(f)
        except (OSError, ValueError):
            s.raw = {}
        s.v = {}
        box = ttk.Frame(root, padding=10); box.pack(fill='both', expand=True)
        for r, (key, label) in enumerate(FIELDS):
            a, _, b = key.partition('.')
            val = (s.raw.get(a) or {}).get(b) if b else s.raw.get(a)
            s.v[key] = tk.StringVar(value=str(val if val is not None else DEFAULTS.get(key, '')))
            ttk.Label(box, text=label).grid(row=r, column=0, sticky='w')
            ttk.Entry(box, textvariable=s.v[key], width=60, show='*' if key in ('secret', 'sql.password') else '').grid(row=r, column=1, sticky='we', pady=1)
        r = len(FIELDS)
        s.w_in = tk.BooleanVar(value=s.raw.get('write_in', True))
        s.w_out = tk.BooleanVar(value=s.raw.get('write_out', True))
        cur = s.raw.get('cancel_mode', 'mark_deleted')
        s.mode = tk.StringVar(value=next((k for k, m in MODES.items() if m == cur), list(MODES)[0]))
        ttk.Checkbutton(box, text='Ghi lượt VÀO', variable=s.w_in).grid(row=r, column=0, sticky='w')
        ttk.Checkbutton(box, text='Ghi lượt RA', variable=s.w_out).grid(row=r, column=1, sticky='w')
        ttk.Label(box, text='Khi admin hủy điểm danh').grid(row=r + 1, column=0, sticky='w')
        ttk.Combobox(box, textvariable=s.mode, values=list(MODES), state='readonly').grid(row=r + 1, column=1, sticky='w')

        def buttons(parent, items):
            bar = ttk.Frame(parent); bar.pack(anchor='w', pady=4)
            for text, cmd in items:
                b = ttk.Button(bar, text=text, command=cmd); b.pack(side='left', padx=2); s.locked.append(b)
        bar = ttk.Frame(root, padding=(10, 0)); bar.pack(fill='x')
        buttons(bar, [('Lưu', s.save), ('Thử Apps Script', s.ping), ('Thử SQL', s.test_sql),
                      ('Chạy thử', lambda: s.start(False)), ('Bắt đầu ghi', lambda: s.start(True))])
        ttk.Button(bar, text='Dừng', command=s.stop.set).pack(anchor='w')
        d = ttk.LabelFrame(root, text='Xóa dữ liệu chấm công QR đã ghi vào SQL', padding=6); d.pack(fill='x', padx=10, pady=6)
        row = ttk.Frame(d); row.pack(anchor='w')
        s.since, s.until, s.acs = tk.StringVar(), tk.StringVar(), tk.StringVar()
        for text, var, w in (('Từ (yyyy-mm-dd)', s.since, 11), ('Đến', s.until, 11), ('Mã AC (cách nhau dấu phẩy, trống = tất cả)', s.acs, 18)):
            ttk.Label(row, text=text).pack(side='left'); ttk.Entry(row, textvariable=var, width=w).pack(side='left', padx=4)
        buttons(d, [('Xem trước và xóa', s.delete)])
        s.out = scrolledtext.ScrolledText(root, height=10); s.out.pack(fill='both', expand=True, padx=10, pady=(0, 10))

        h = logging.Handler(); h.emit = lambda rec: s.q.put(('log', h.format(rec)))
        h.setFormatter(logging.Formatter('%(asctime)s %(message)s')); agent.log.addHandler(h)
        fh = logging.handlers.RotatingFileHandler(os.path.join(agent.HERE, 'agent.log'), maxBytes=1000000, backupCount=3, encoding='utf-8')
        fh.setFormatter(h.formatter); agent.log.addHandler(fh); agent.log.setLevel(logging.INFO)
        s.poll()
        if '--auto' in sys.argv:
            root.after(1000, lambda: s.start(True))

    def poll(s):
        while not s.q.empty():
            kind, val = s.q.get()
            if kind == 'log':
                s.out.insert('end', val + '\n'); s.out.see('end')
            elif kind == 'idle':
                s.busy = False
                for b in s.locked: b.state(['!disabled'])
                if val: val()
        s.root.after(200, s.poll)

    def save(s):
        raw = dict(s.raw)
        for key, var in s.v.items():
            a, _, b = key.partition('.')
            val = var.get() if key == 'sql.password' else var.get().strip()
            if key == 'company_id': val = val.upper()
            if key in ('sql.port', 'target.attno_value'):
                if not val.isdigit():
                    messagebox.showerror('Sai dữ liệu', 'Cổng và Số máy phải là số.'); return None
                val = int(val)
            if b: raw[a] = dict(raw.get(a) or {}, **{b: val})
            else: raw[a] = val
        if not raw['company_id']:
            messagebox.showerror('Thiếu', 'Hãy nhập Mã công ty.'); return None
        raw.pop('groups', None); raw.pop('pmcc_config_txt', None)
        raw.update(write_in=s.w_in.get(), write_out=s.w_out.get(), cancel_mode=MODES[s.mode.get()])
        try:
            with open(PATH, 'w', encoding='utf-8') as f:
                json.dump(raw, f, ensure_ascii=False, indent=2)
            s.raw = raw
            return agent.load_config(PATH)
        except (Exception, SystemExit) as e:
            messagebox.showerror('Cấu hình lỗi', str(e))

    def job(s, fn, done=None):
        if s.busy: return
        s.busy = True
        for b in s.locked: b.state(['disabled'])
        def work():
            after = None
            try:
                res = fn()
                if done: after = lambda: done(res)
            except (Exception, SystemExit) as e:
                agent.log.error('LỖI: %s', e)
            s.q.put(('idle', after))
        threading.Thread(target=work, daemon=True).start()

    def ping(s):
        cfg = s.save()
        if cfg: s.job(lambda: (agent.call_script(cfg, 'sqlPull', {'limit': 1}), agent.log.info('Apps Script: OK')))

    def test_sql(s):
        cfg = s.save()
        if not cfg: return
        def fn():
            conn = agent.connect(agent.resolve_sql(cfg))
            try: agent.load_meta(conn, cfg['target'])
            finally: conn.close()
            agent.log.info('SQL: kết nối và cấu trúc bảng OK')
        s.job(fn)

    def start(s, commit):
        cfg = s.save()
        if not cfg or s.busy: return
        s.stop.clear()
        def fn():
            agent.log.info('Bắt đầu %s', 'GHI THẬT' if commit else 'chạy thử (không ghi)')
            while not s.stop.is_set():
                try: agent.run_cycle(cfg, commit, 0)
                except (Exception, SystemExit) as e: agent.log.error('Vòng lỗi: %s', e)
                if not commit or s.stop.wait(max(15, int(cfg['poll_seconds']))): break
            agent.log.info('Đã dừng.')
        s.job(fn)

    def delete(s):
        cfg = s.save()
        if not cfg or s.busy: return
        since, until = s.since.get().strip(), s.until.get().strip()
        acs = [x.strip() for x in s.acs.get().split(',') if x.strip()]
        if not since or not until:
            messagebox.showerror('Thiếu', 'Phải nhập cả ngày Từ và Đến.'); return
        def confirm(n):
            if n and messagebox.askyesno('Xác nhận xóa', 'Đánh dấu xóa %d dòng QR từ %s đến %s (%s)?' % (n, since, until, ', '.join(acs) or 'TẤT CẢ mã AC'), default='no'):
                s.job(lambda: agent.rollback(cfg, since, True, until, acs))
        s.job(lambda: agent.rollback(cfg, since, False, until, acs), confirm)


if __name__ == '__main__':
    import logging.handlers
    root = tk.Tk(); App(root); root.mainloop()
