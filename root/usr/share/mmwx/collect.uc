'use strict';
import * as fs from 'fs';
import { connect } from 'ubus';

// The rpcd method only reads the last complete snapshot. No shell inputs from clients.
const cache = '/var/run/mmwx/dashboard.json';
const bus = connect();
function read(path) { return trim(fs.readfile(path) ?? ''); }
function number(path) {
    let v = read(path);
    return match(v, /^-?[0-9]+$/) ? +v : null;
}
function command(cmd) {
    let p = fs.popen(cmd, 'r');
    if (!p) return '';
    let data = '';
    while (length(data) < 2097152) {
        let chunk = p.read(8192);
        if (!length(chunk ?? '')) break;
        data += chunk;
    }
    p.close();
    return trim(data);
}
function decode(s) {
    try { return json(s); } catch (e) { return {}; }
}
function cpu() {
    let parts = split(split(read('/proc/stat'), '\n')[0], /\s+/);
    let total = 0;
    for (let i = 1; i <= 8; i++) total += +(parts[i] ?? 0);
    return [total, +parts[4] + +parts[5]];
}
function temperature() {
    for (let h in fs.glob('/sys/class/hwmon/hwmon*') ?? []) {
        if (match(read(h + '/name'), /^(coretemp|k10temp|zenpower|cpu_thermal)$/)) {
            let t = number(h + '/temp1_input');
            if (t != null) return t / 1000.0;
        }
    }
    for (let z in fs.glob('/sys/class/thermal/thermal_zone*') ?? []) {
        if (match(read(z + '/type'), /cpu|soc|pkg|core/i)) {
            let t = number(z + '/temp');
            if (t != null) return t / 1000.0;
        }
    }
    return null;
}
function storage() {
    let out = command('df -k /overlay 2>/dev/null || df -k / 2>/dev/null');
    let m = match(out, /(\d+)\s+(\d+)\s+(\d+)\s+\d+%/);
    return m ? [+m[2] * 1024, +m[1] * 1024] : null;
}
function uplink() {
    let list = bus.call('network.interface', 'dump', {})?.interface ?? [];
    let best = null, cost = null, gateway = null, v6 = null;
    for (let link in list) {
        if (link.interface == 'wan6' && link.up)
            v6 = link['ipv6-address']?.[0]?.address;
        if (link.interface == 'wan' && cost == null) best = link;
        if (!link.up) continue;
        for (let route in link.route ?? []) {
            if (route.target != '0.0.0.0' || +route.mask != 0 || (+route.table > 0 && +route.table != 254)) continue;
            let metric = +(route.metric ?? link.metric ?? 0);
            if (cost == null || metric < cost) {
                best = link;
                cost = metric;
                gateway = route.nexthop;
            }
        }
    }
    let dev = best?.l3_device ?? best?.device;
    if (!match(dev ?? '', /^[a-zA-Z0-9_.:@-]+$/)) dev = null;
    return {
        name: best?.interface, dev, up: best?.up, proto: best?.proto, gateway,
        ip: best?.['ipv4-address']?.[0]?.address, dns: best?.['dns-server'] ?? [],
        ipv6: best?.['ipv6-address']?.[0]?.address ?? v6
    };
}
let lastAcct = {}, daily = {}, lastDay = null;
function clients(wan, day, mono) {
    let names = {}, seen = {}, totals = {}, result = [];
    for (let line in split(read('/tmp/dhcp.leases'), '\n')) {
        let f = split(line, /\s+/);
        if (length(f) >= 4 && f[3] != '*') names[lc(f[1])] = f[3];
    }
    // A DHCP lease alone is not evidence that a device is online.
    for (let line in split(command('ip -4 neigh show 2>/dev/null'), '\n')) {
        let f = split(line, /\s+/);
        if (length(f) < 6 || (f[2] == wan.dev && wan.name != 'lan') || f[3] != 'lladdr' ||
            !match(line, / (REACHABLE|DELAY|PROBE|PERMANENT)$/)) continue;
        seen[lc(f[4])] = f[0];
    }
    let usage = decode(command('/usr/sbin/nlbw -c json -g mac 2>/dev/null'));
    let cols = {};
    for (let i, key in usage.columns ?? []) cols[key] = +i;
    if (cols.mac != null && cols.rx_bytes != null && cols.tx_bytes != null) {
        for (let row in usage.data ?? []) {
            let mac = lc(row[cols.mac] ?? '');
            if (!totals[mac]) totals[mac] = [0, 0, mono];
            totals[mac][0] += +row[cols.rx_bytes];
            totals[mac][1] += +row[cols.tx_bytes];
        }
    }
    if (day != lastDay) { daily = {}; lastAcct = {}; lastDay = day; }
    let rates = {};
    for (let mac, cur in totals) {
        let prev = lastAcct[mac];
        if (!prev || mono <= prev[2] || cur[0] < prev[0] || cur[1] < prev[1]) continue;
        let rx = cur[0] - prev[0], tx = cur[1] - prev[1];
        daily[mac] = (daily[mac] ?? 0) + rx + tx;
        rates[mac] = [rx / (mono - prev[2]), tx / (mono - prev[2])];
    }
    lastAcct = totals;
    for (let mac, ip in seen) {
        if (length(result) >= 256) break;
        push(result, { mac, ip, name: names[mac], rate: rates[mac], bytes: daily[mac] });
    }
    return result;
}

let recent = [], hours = [], bucket = null, last = null, tick = 0;
let devices = [], disk = null, latency = null, board = {}, temps = null;
function sample() {
    let now = time(), dt = localtime(now);
    let midnight = now - dt.hour * 3600 - dt.min * 60 - dt.sec;
    let info = bus.call('system', 'info', {}) ?? {};
    let mono = +split(read('/proc/uptime'), ' ')[0];
    let wan = uplink(), ticks = cpu(), load = null, rate = null;
    let base = '/sys/class/net/' + wan.dev + '/statistics/';
    let rx = number(base + 'rx_bytes'), tx = number(base + 'tx_bytes');
    if (!last || mono < last.mono || now < last.now || now - last.now > 90) {
        recent = [];
        if (last && now < last.now) hours = [];
        bucket = null;
        last = null;
        tick = 0;
    }
    if (last && last.dev != wan.dev) {
        tick = 0;
        recent = [];
        bucket = null;
    }
    if (last && ticks[0] > last.cpu[0])
        load = 100.0 - 100.0 * (ticks[1] - last.cpu[1]) / (ticks[0] - last.cpu[0]);
    if (wan.up && last?.up && last.dev == wan.dev && mono > last.mono &&
        rx != null && tx != null && last.rx != null && last.tx != null &&
        rx >= last.rx && tx >= last.tx) {
        let span = mono - last.mono;
        rate = [(rx - last.rx) / span, (tx - last.tx) / span];
        push(recent, [now, int(rate[0]), int(rate[1])]);
        let start = now - (dt.min % 30) * 60 - dt.sec;
        if (bucket && start != bucket.start) {
            push(hours, [bucket.start, int(bucket.rx / bucket.span), int(bucket.tx / bucket.span)]);
            bucket = null;
        }
        if (!bucket) bucket = { start, rx: 0, tx: 0, span: 0 };
        bucket.rx += rx - last.rx;
        bucket.tx += tx - last.tx;
        bucket.span += span;
    }
    while (length(recent) && (recent[0][0] < now - 900 || length(recent) > 181)) shift(recent);
    while (length(hours) && (hours[0][0] < now - 604800 || length(hours) > 336)) shift(hours);
    last = { now, mono, dev: wan.dev, up: wan.up, rx, tx, cpu: ticks };
    if (tick % 6 == 0) {
        board = bus.call('system', 'board', {}) ?? {};
        devices = clients(wan, midnight, mono);
        disk = storage();
        temps = temperature();
        latency = null;
        if (wan.up && match(wan.gateway ?? '', /^\d+\.\d+\.\d+\.\d+$/) && wan.gateway != '0.0.0.0') {
            let m = match(command('ping -c 1 -W 1 ' + wan.gateway + ' 2>/dev/null'), /time=([0-9.]+)/);
            if (m) latency = +m[1];
        }
    }
    tick++;
    let nat = decode(read('/tmp/maofan-nat.json'));
    let net = '/proc/sys/net/netfilter/nf_conntrack_';
    let mem = info.memory ?? {};
    let avail = mem.available ?? (mem.free != null ? mem.free + (mem.buffered ?? 0) + (mem.cached ?? 0) : null);
    let series = slice(hours, 0);
    if (bucket) push(series, [bucket.start, int(bucket.rx / bucket.span), int(bucket.tx / bucket.span)]);
    let data = {
        now, midnight, uptime: info.uptime, hostname: board.hostname,
        release: board.release?.description, wan, rate, recent, series,
        load, disk, temps, devices, latency,
        memory: mem.total && avail != null ? [mem.total - avail, mem.total] : null,
        count: number(net + 'count'), limit: number(net + 'max'),
        congestion: read('/proc/sys/net/ipv4/tcp_congestion_control'),
        nat: wan.ip && nat?.wan_ip == wan.ip && nat.time <= now && now - nat.time < 43200 ? nat.type : null
    };
    if (fs.writefile(cache + '.new', sprintf('%J', data))) fs.rename(cache + '.new', cache);
}
while (true) {
    sample();
    sleep(5000);
}
