#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Agent đưa điểm danh (Google Sheet) vào SQL Server của phần mềm chấm công PMCC / TimeGold.

Chạy trên MỘT máy trong mạng công ty, cùng mạng với SQL Server. Agent chỉ gọi RA internet (HTTPS tới Apps Script),
không mở cổng vào mạng công ty.

Lệnh (thử theo đúng thứ tự):
  python agent.py ping                              kiểm tra khóa bí mật + URL Apps Script
  python agent.py probe [--check-ac 7235 ...]       chỉ ĐỌC SQL: xem cấu trúc bảng log, quyền ghi, giá trị AttNo
  python agent.py run --once                        CHẠY THỬ: in ra việc sẽ làm, KHÔNG ghi SQL, KHÔNG báo đã nhận
  python agent.py run --once --commit --limit 1     ghi thật đúng 1 sự kiện để kiểm tra trong PMCC
  python agent.py run --commit                      chạy liên tục (mỗi poll_seconds giây)
  python agent.py rollback --since 2026-12-03       xem các dòng QR đã ghi (thêm --commit để đánh dấu xóa kiểu PMCC)
"""
import argparse
import hashlib
import hmac
import json
import logging
import logging.handlers
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(sys.executable if getattr(sys, 'frozen', False) else __file__))
NUMERIC_TYPES = {'int', 'bigint', 'smallint', 'tinyint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney'}
LOCAL_TZ = timezone(timedelta(hours=7))
log = logging.getLogger('agent')


# ----------------------------------------------------------------------------- cấu hình
def load_config(path):
    with open(path, 'r', encoding='utf-8-sig') as f:
        cfg = json.load(f)
    for k in ('script_url', 'secret'):
        if not cfg.get(k) or 'THAY' in str(cfg[k]):
            raise SystemExit('config.json: chưa điền "%s".' % k)
    if not re.match(r'^https://script\.google\.com/macros/s/[^/]+/exec$', cfg['script_url']):
        raise SystemExit('config.json: script_url phải là URL Web App kết thúc bằng /exec.')
    cfg.setdefault('sql', {})
    cfg.setdefault('target', {})
    # Nhiều công ty / nhiều database PMCC: mục "groups" ánh xạ Nhóm SQL (cột "Nhóm SQL" trong sheet CongTy) -> kết nối riêng.
    cfg['groups'] = {str(k).strip().upper(): v for k, v in (cfg.get('groups') or {}).items()}
    cfg.setdefault('cancel_mode', 'mark_deleted')
    cfg.setdefault('deleted_attno', -1000)
    cfg.setdefault('poll_seconds', 60)
    cfg.setdefault('batch', 50)
    t = cfg['target']
    t.setdefault('emp_col', 'EmpID')
    t.setdefault('time_col', 'CheckTime')
    t.setdefault('attno_col', 'AttNo')
    t.setdefault('attno_value', None)
    t.setdefault('extra_columns', {})
    return cfg


def resolve_sql(cfg):
    """Thông tin kết nối: ưu tiên mục "sql" trong config; thiếu thì đọc từ Config.txt của PMCC
    (dòng 4 = database, 5 = server, 6 = user, 7 = mật khẩu - đây là phỏng đoán từ file mẫu, nếu sai hãy điền tay)."""
    sql = dict(cfg.get('sql') or {})
    path = cfg.get('pmcc_config_txt')
    if path and not all(sql.get(k) for k in ('server', 'database', 'user', 'password')):
        with open(path, 'r', encoding='utf-8-sig', errors='replace') as f:
            lines = [x.strip() for x in f.read().splitlines()]
        if len(lines) < 7:
            raise SystemExit('Config.txt của PMCC không đủ dòng để đọc thông tin SQL - hãy điền mục "sql" trong config.json.')
        guess = {'database': lines[3], 'server': lines[4], 'user': lines[5], 'password': lines[6]}
        for k, v in guess.items():
            if not sql.get(k):
                sql[k] = v
    missing = [k for k in ('server', 'database', 'user', 'password') if not sql.get(k)]
    if missing:
        raise SystemExit('Thiếu thông tin SQL: %s (điền mục "sql" hoặc đặt "pmcc_config_txt").' % ', '.join(missing))
    sql.setdefault('port', 1433)
    return sql


def connect(sql):
    try:
        import pymssql
    except ImportError:
        raise SystemExit('Chưa cài pymssql. Chạy: pip install pymssql')
    return pymssql.connect(server=sql['server'], port=str(sql['port']), user=sql['user'], password=sql['password'],
                           database=sql['database'], login_timeout=15, timeout=60, charset='UTF-8', autocommit=False)


def qident(name):
    """Tên bảng/cột -> [tên] an toàn (chỉ chữ, số, _ và dấu chấm tách schema)."""
    if not re.match(r'^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$', str(name)):
        raise SystemExit('Tên không hợp lệ: %r' % name)
    return '.'.join('[%s]' % p for p in str(name).split('.'))


# ----------------------------------------------------------------------------- gọi Apps Script
def sign(secret, ts, action, data_str):
    msg = ('%s.%s.%s' % (ts, action, data_str)).encode('utf-8')
    return hmac.new(secret.encode('utf-8'), msg, hashlib.sha256).hexdigest()


def call_script(cfg, action, data):
    if cfg.get('company_id'):
        data = dict(data, companyId=cfg['company_id'])
    ts = str(int(time.time()))
    data_str = json.dumps(data, separators=(',', ':'), ensure_ascii=False)
    body = json.dumps({'action': action, 'ts': ts, 'data': data_str, 'sig': sign(cfg['secret'], ts, action, data_str)},
                      ensure_ascii=False).encode('utf-8')
    req = urllib.request.Request(cfg['script_url'], data=body, method='POST',
                                 headers={'Content-Type': 'application/json; charset=utf-8'})
    # Apps Script trả 302 sang script.googleusercontent.com; urllib tự theo (POST -> GET) và nhận JSON.
    with urllib.request.urlopen(req, timeout=90) as r:
        txt = r.read().decode('utf-8', 'replace')
    try:
        resp = json.loads(txt)
    except ValueError:
        raise RuntimeError('Apps Script không trả JSON (kiểm tra URL /exec, đã tạo Phiên bản mới, quyền "Anyone"): ' + txt[:150])
    if not resp.get('ok'):
        raise RuntimeError('Apps Script báo lỗi: %s' % resp.get('error'))
    return resp


# ----------------------------------------------------------------------------- chuyển sự kiện -> câu lệnh SQL
def parse_local(iso):
    dt = datetime.fromisoformat(iso)
    if dt.tzinfo is not None:
        dt = dt.astimezone(LOCAL_TZ).replace(tzinfo=None)
    return dt.replace(microsecond=0)


def emp_value(ac, dtype):
    ac = str(ac).strip()
    if dtype in NUMERIC_TYPES:
        if not re.match(r'^\d+$', ac):
            raise ValueError('Mã AC "%s" không phải số nhưng cột mã nhân viên kiểu %s' % (ac, dtype))
        return int(ac)
    return ac


def time_value(iso, dtype):
    t = parse_local(iso)
    return t.replace(second=0) if dtype == 'smalldatetime' else t


def plan_event(ev, tcfg, meta, cancel_mode='mark_deleted', deleted_attno=-1000):
    """Trả về danh sách (mô tả, câu lệnh, tham số). Không chạm SQL nên kiểm thử được."""
    T, E, C, A = qident(tcfg['table']), qident(tcfg['emp_col']), qident(tcfg['time_col']), tcfg.get('attno_col') or ''
    emp = emp_value(ev['acCode'], meta.get(tcfg['emp_col'].lower()))
    ctype = meta.get(tcfg['time_col'].lower())
    plans = []
    kind = ev['eventType']
    if kind in ('IN', 'OUT'):
        t = time_value(ev['occurredAt'], ctype)
        cols, vals = [E, C], [emp, t]
        if A:
            if tcfg.get('attno_value') is None:
                raise ValueError('Chưa đặt target.attno_value')
            cols.append(qident(A)); vals.append(tcfg['attno_value'])
        for col, v in (tcfg.get('extra_columns') or {}).items():
            cols.append(qident(col)); vals.append(t if v == '$time' else v)
        # Khóa theo nguồn QR để không nhầm với log máy thật; HOLDLOCK giảm race khi agent chạy chồng.
        if A:
            sql = 'IF NOT EXISTS (SELECT 1 FROM %s WITH (UPDLOCK, HOLDLOCK) WHERE %s=%%s AND %s=%%s AND %s=%%s) INSERT INTO %s (%s) VALUES (%s)' % (
                T, E, C, qident(A), T, ','.join(cols), ','.join(['%s'] * len(vals)))
            params = tuple([emp, t, tcfg['attno_value']] + vals)
        else:
            sql = 'IF NOT EXISTS (SELECT 1 FROM %s WITH (UPDLOCK, HOLDLOCK) WHERE %s=%%s AND %s=%%s) INSERT INTO %s (%s) VALUES (%s)' % (
                T, E, C, T, ','.join(cols), ','.join(['%s'] * len(vals)))
            params = tuple([emp, t] + vals)
        plans.append(('GHI %s emp=%s time=%s' % (kind, emp, t), sql, params))
        return plans
    elif kind in ('CANCEL_OUT', 'CANCEL_ALL'):
        if cancel_mode == 'ignore':
            return plans
        for ce in ev.get('cancelledEvents') or []:
            t = time_value(ce['occurredAt'], ctype)
            if cancel_mode == 'delete':
                plans.append(('XOA %s emp=%s time=%s' % (ce.get('eventType'), emp, t),
                              'DELETE FROM %s WHERE %s=%%s AND %s=%%s AND %s=%%s' % (T, E, C, qident(A)), (emp, t, tcfg.get('attno_value'))))
            else:
                if not A:
                    raise ValueError('cancel_mode=mark_deleted cần target.attno_col')
                plans.append(('DANH DAU XOA %s emp=%s time=%s' % (ce.get('eventType'), emp, t),
                              'UPDATE %s SET %s=%%s WHERE %s=%%s AND %s=%%s AND %s=%%s AND (%s IS NULL OR %s<>%%s)' % (T, qident(A), E, C, qident(A), qident(A), qident(A)),
                              (deleted_attno, emp, t, tcfg.get('attno_value'), deleted_attno)))
    else:
        raise ValueError('eventType không hỗ trợ: %s' % kind)
    return plans


def load_meta(conn, tcfg):
    cur = conn.cursor()
    schema, _, name = (tcfg['table'] if '.' in tcfg['table'] else 'dbo.' + tcfg['table']).partition('.')
    cur.execute('SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=%s AND TABLE_NAME=%s',
                (schema, name))
    meta = {r[0].lower(): r[1].lower() for r in cur.fetchall()}
    if not meta:
        raise SystemExit('Không thấy bảng %s trong database. Chạy "probe" để xem các bảng log.' % tcfg['table'])
    need = [tcfg['emp_col'], tcfg['time_col']] + ([tcfg['attno_col']] if tcfg.get('attno_col') else []) + list((tcfg.get('extra_columns') or {}).keys())
    absent = [c for c in need if c.lower() not in meta]
    if absent:
        raise SystemExit('Bảng %s không có cột: %s (cột hiện có: %s)' % (tcfg['table'], ', '.join(absent), ', '.join(sorted(meta))))
    return meta


def check_attno(tcfg, needed=True):
    """AttNo là cột Số máy trong PMCC. Số âm PMCC dùng riêng (-1..-4 nhập tay, -999 sửa giờ, -1000 đã xóa) nên cấm."""
    if not tcfg.get('attno_col'):
        return
    v = tcfg.get('attno_value')
    if v is None:
        if needed:
            raise SystemExit('config.json: chưa đặt target.attno_value (xem phần AttNo trong kết quả probe).')
        return
    if not isinstance(v, int) or isinstance(v, bool) or v <= 0:
        raise SystemExit('target.attno_value phải là số nguyên dương (số âm được PMCC dùng riêng), khuyến nghị 99.')


def group_cfg(cfg, group):
    """Cấu hình SQL của một nhóm. Không khai báo "groups" -> dùng cấu hình chung (một database cho mọi công ty).
    Trả về None nếu có "groups" nhưng thiếu nhóm được yêu cầu."""
    groups = cfg.get('groups') or {}
    if not groups:
        return cfg
    g = groups.get((group or 'MAIN').strip().upper())
    if g is None:
        return None
    out = dict(cfg)
    out['sql'] = dict(g.get('sql') or cfg.get('sql') or {})
    t = dict(cfg.get('target') or {})
    t.update(g.get('target') or {})
    out['target'] = t
    for k in ('cancel_mode', 'deleted_attno', 'pmcc_config_txt'):
        if k in g:
            out[k] = g[k]
    return out


# ----------------------------------------------------------------------------- một vòng xử lý
def process_group(gcfg, events, commit):
    """Ghi các sự kiện của MỘT nhóm vào đúng database của nhóm đó. Trả về danh sách kết quả để báo lại Apps Script."""
    tcfg = gcfg['target']
    if not tcfg.get('table'):
        raise SystemExit('config.json: chưa đặt target.table. Chạy "python agent.py probe" để chọn bảng.')
    check_attno(tcfg, commit)
    conn = connect(resolve_sql(gcfg))
    results = []
    try:
        meta = load_meta(conn, tcfg)
        cur = conn.cursor()
        for ev in events:
            eid = ev.get('eventId')
            kind = str(ev.get('eventType'))
            if kind in ('IN', 'OUT') and not gcfg.get('write_' + kind.lower(), True):
                log.info('Bỏ qua lượt %s theo cấu hình', kind)
                results.append({'eventId': eid, 'ok': True, 'note': 'Bỏ qua theo cấu hình agent'})
                continue
            try:
                plans = plan_event(ev, tcfg, meta, gcfg['cancel_mode'], gcfg['deleted_attno'])
                notes = []
                for desc, sql, params in plans:
                    if not commit:
                        log.info('[CHAY THU] %s (không ghi)', desc)
                        continue
                    cur.execute(sql, params)
                    n = cur.rowcount
                    notes.append('%s -> %s' % (desc.split(' emp=')[0], 'đã có sẵn/không có dòng' if n in (0, -1) else '%d dòng' % n))
                    log.info('%s -> %s', desc, notes[-1])
                if commit:
                    conn.commit()
                results.append({'eventId': eid, 'ok': True, 'note': ('[%s] ' % ev.get('companyId') if ev.get('companyId') else '') + '; '.join(notes)[:140]})
            except Exception as e:  # lỗi của riêng sự kiện này
                if commit:
                    conn.rollback()
                log.warning('Lỗi sự kiện %s: %s', eid, e)
                results.append({'eventId': eid, 'ok': False, 'error': str(e)[:180]})
    finally:
        conn.close()
    return results


def run_cycle(cfg, commit, limit):
    events = call_script(cfg, 'sqlPull', {'limit': limit or cfg['batch']}).get('events', [])
    cid = str(cfg.get('company_id') or '').upper()
    if cid:  # chặn thêm ở phía agent, sự kiện công ty khác không ghi và không báo nhận
        events = [e for e in events if str(e.get('companyId') or '').upper() == cid]
    if not events:
        log.info('Không có sự kiện chờ.')
        return 0
    by_group = {}
    for ev in events:
        # Không khai báo "groups": mọi sự kiện dùng chung một database. Có "groups": sự kiện không có nhóm coi là MAIN.
        key = ((ev.get('sqlGroup') or 'MAIN').strip().upper()) if cfg.get('groups') else ''
        by_group.setdefault(key, []).append(ev)
    results = []
    for group, evs in by_group.items():
        gcfg = group_cfg(cfg, group)
        if gcfg is None:
            msg = 'config.json: chưa khai báo nhóm SQL "%s" trong mục "groups".' % (group or 'MAIN')
            log.error('%s (%d sự kiện sẽ báo lỗi)', msg, len(evs))
            results.extend({'eventId': ev.get('eventId'), 'ok': False, 'error': msg[:180]} for ev in evs)
            continue
        try:
            results.extend(process_group(gcfg, evs, commit))
        except SystemExit as e:   # lỗi cấu hình của riêng nhóm này: không báo đã nhận, các nhóm khác vẫn chạy
            log.error('Nhóm %s: %s', group or 'MAIN', e)
        except Exception as e:    # SQL tắt/không kết nối: để sự kiện chờ, lần sau thử lại
            log.error('Nhóm %s: lỗi kết nối/ghi SQL: %s', group or 'MAIN', e)
    if commit:
        if results:
            call_script(cfg, 'sqlAck', {'results': results})
        log.info('Đã báo kết quả %d/%d sự kiện (%d lỗi).', len(results), len(events), sum(1 for r in results if not r['ok']))
    else:
        log.info('Chạy thử: %d sự kiện, KHÔNG ghi và KHÔNG báo đã nhận (sẽ lấy lại ở lần sau).', len(events))
    return len(events)


# ----------------------------------------------------------------------------- rollback
def rollback(cfg, since, commit, until=None, acs=None):
    """Đánh dấu xóa (AttNo=-1000) các dòng do agent ghi (AttNo = attno_value), lọc theo ngày và Mã AC. Trả về số dòng."""
    tcfg = cfg['target']
    if not tcfg.get('attno_col'):
        raise SystemExit('rollback cần target.attno_col.')
    check_attno(tcfg, True)
    T, C, A, E = (qident(x) for x in (tcfg['table'], tcfg['time_col'], tcfg['attno_col'], tcfg['emp_col']))
    where, params = '%s=%%s AND %s>=%%s' % (A, C), [tcfg['attno_value'], datetime.strptime(since, '%Y-%m-%d')]
    if until:  # tính trọn ngày "đến"
        where += ' AND %s<%%s' % C
        params.append(datetime.strptime(until, '%Y-%m-%d') + timedelta(days=1))
    conn = connect(resolve_sql(cfg))
    try:
        meta = load_meta(conn, tcfg)
        if acs:
            where += ' AND %s IN (%s)' % (E, ','.join(['%s'] * len(acs)))
            params += [emp_value(a, meta.get(tcfg['emp_col'].lower())) for a in acs]
        cur = conn.cursor()
        cur.execute('SELECT COUNT(*) FROM %s WHERE %s' % (T, where), tuple(params))
        n = cur.fetchall()[0][0]
        log.info('Tìm thấy %s dòng QR phù hợp.', n)
        if n and commit:
            cur.execute('UPDATE %s SET %s=%%s WHERE %s' % (T, A, where), tuple([cfg['deleted_attno']] + params))
            conn.commit()
            log.info('Đã đánh dấu xóa %s dòng.', cur.rowcount)
        return n
    finally:
        conn.close()


# ----------------------------------------------------------------------------- probe (chỉ đọc)
def probe(cfg, check_ac):
    out = open(os.path.join(HERE, 'probe_output.txt'), 'w', encoding='utf-8')

    def P(*a):
        line = ' '.join(str(x) for x in a)
        print(line); out.write(line + '\n')

    sql = resolve_sql(cfg)
    conn = connect(sql)
    cur = conn.cursor()

    def q(text, params=None):
        try:
            cur.execute(text, params) if params is not None else cur.execute(text)
            return cur.fetchall()
        except Exception as e:
            P('   (lỗi truy vấn: %s)' % str(e)[:150])
            return []

    P('== Kết nối: server=%s database=%s user=%s' % (sql['server'], sql['database'], sql['user']))
    r = q('SELECT @@VERSION')
    P('Phiên bản:', (r[0][0] if r else '?').split('\n')[0])
    r = q("SELECT IS_SRVROLEMEMBER('sysadmin'), IS_MEMBER('db_owner'), IS_MEMBER('db_datawriter')")
    if r: P('Quyền: sysadmin=%s db_owner=%s db_datawriter=%s' % tuple(r[0]))
    cands = q("SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE COLUMN_NAME IN ('EmpID','CheckTime') "
              "GROUP BY TABLE_SCHEMA, TABLE_NAME HAVING COUNT(DISTINCT COLUMN_NAME)=2 ORDER BY TABLE_NAME")
    P('\n== Bảng có cả EmpID và CheckTime (ứng viên bảng log): %s' % ', '.join('%s.%s' % (a, b) for a, b in cands))
    for schema, name in cands[:12]:
        full = '%s.%s' % (schema, name)
        P('\n---- %s' % full)
        for c in q('SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS '
                   'WHERE TABLE_SCHEMA=%s AND TABLE_NAME=%s ORDER BY ORDINAL_POSITION', (schema, name)):
            P('   cột %-16s %-12s len=%s null=%s' % c)
        r = q('SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id=OBJECT_ID(%s) AND p.index_id IN (0,1)', (full,))
        P('   số dòng ~', r[0][0] if r else '?')
        for perm in ('INSERT', 'UPDATE', 'DELETE'):
            r = q("SELECT HAS_PERMS_BY_NAME(%s, 'OBJECT', %s)", (full, perm))
            P('   quyền %s: %s' % (perm, 'CÓ' if r and r[0][0] == 1 else 'KHÔNG'))
        r = q('SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID(%s)', (full,))
        P('   trigger:', ', '.join(x[0] for x in r) or 'không có')
        for i in q('SELECT name, is_unique, is_primary_key FROM sys.indexes WHERE object_id=OBJECT_ID(%s) AND type>0', (full,)):
            P('   index %s unique=%s primary=%s' % i)
        has_att = bool(q("SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=%s AND TABLE_NAME=%s AND COLUMN_NAME='AttNo'", (schema, name)))
        T = qident(full)
        if has_att:
            P('   AttNo trong 30 ngày gần nhất (giá trị: số dòng):')
            for a, n in q('SELECT AttNo, COUNT(*) FROM %s WHERE CheckTime >= DATEADD(day,-30,GETDATE()) GROUP BY AttNo ORDER BY COUNT(*) DESC' % T):
                P('      %s: %s' % (a, n))
        P('   5 dòng mới nhất (che bớt nếu cần trước khi gửi cho người khác):')
        sel = 'EmpID, CheckTime' + (', AttNo' if has_att else '')
        for row in q('SELECT TOP 5 %s FROM %s ORDER BY CheckTime DESC' % (sel, T)):
            P('      ', row)
        for ac in check_ac or []:
            r = q('SELECT COUNT(*), MAX(CheckTime) FROM %s WHERE EmpID=%%s' % T, (ac,))
            P('   Mã AC %s: %s dòng, mới nhất %s' % (ac, r[0][0] if r else '?', r[0][1] if r else '?'))
    if check_ac:
        P('\n== Mã AC có trong bảng Employees (PMCC nối TC3.EmpID = Employees.EmpID, thiếu thì không hiện tên/không tính công):')
        for ac in check_ac:
            r = q('SELECT COUNT(*) FROM Employees WHERE EmpID=%s', (ac,))
            P('   Mã AC %s: %s' % (ac, 'CÓ' if r and r[0][0] else 'KHÔNG THẤY'))
    conn.close()
    P('\nĐã lưu kết quả vào probe_output.txt')


# ----------------------------------------------------------------------------- main
def setup_logging():
    fmt = logging.Formatter('%(asctime)s %(levelname)s %(message)s')
    h1 = logging.StreamHandler(sys.stdout); h1.setFormatter(fmt)
    h2 = logging.handlers.RotatingFileHandler(os.path.join(HERE, 'agent.log'), maxBytes=1000000, backupCount=3, encoding='utf-8')
    h2.setFormatter(fmt)
    log.setLevel(logging.INFO); log.addHandler(h1); log.addHandler(h2)


def main():
    ap = argparse.ArgumentParser(description='Agent điểm danh -> SQL Server (PMCC)')
    ap.add_argument('command', choices=['ping', 'probe', 'run', 'rollback'])
    ap.add_argument('--config', default=os.path.join(HERE, 'config.json'))
    ap.add_argument('--once', action='store_true', help='run: chỉ một vòng')
    ap.add_argument('--commit', action='store_true', help='run: GHI THẬT vào SQL (mặc định chỉ chạy thử)')
    ap.add_argument('--limit', type=int, default=0, help='run: số sự kiện tối đa mỗi vòng')
    ap.add_argument('--since', help='rollback: từ ngày yyyy-mm-dd')
    ap.add_argument('--group', default='MAIN', help='probe/rollback: Nhóm SQL (khi dùng mục "groups" trong config.json)')
    ap.add_argument('--check-ac', action='append', help='probe: kiểm tra Mã AC này có trong bảng log không (dùng nhiều lần)')
    a = ap.parse_args()
    setup_logging()
    cfg = load_config(a.config)
    if a.command == 'ping':
        r = call_script(cfg, 'sqlPull', {'limit': 1})
        print('OK: chữ ký hợp lệ, Apps Script trả về %d sự kiện chờ (đã giới hạn 1).' % len(r.get('events', [])))
    elif a.command == 'probe':
        gcfg = group_cfg(cfg, a.group)
        if gcfg is None:
            raise SystemExit('config.json: không có nhóm "%s" trong "groups".' % a.group)
        probe(gcfg, a.check_ac)
    elif a.command == 'rollback':
        if not a.since:
            raise SystemExit('rollback cần --since yyyy-mm-dd')
        gcfg = group_cfg(cfg, a.group)
        if gcfg is None:
            raise SystemExit('config.json: không có nhóm "%s" trong "groups".' % a.group)
        rollback(gcfg, a.since, a.commit)
    else:
        if not a.commit:
            log.info('CHẾ ĐỘ CHẠY THỬ (không ghi). Thêm --commit để ghi thật.')
        while True:
            try:
                run_cycle(cfg, a.commit, a.limit)
            except SystemExit:
                raise
            except Exception as e:
                log.error('Vòng lỗi: %s', e)
            if a.once:
                break
            time.sleep(max(15, int(cfg['poll_seconds'])))


if __name__ == '__main__':
    main()
