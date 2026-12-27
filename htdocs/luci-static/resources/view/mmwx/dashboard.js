'use strict';
'require view';
'require rpc';
'require poll';

const snapshot = rpc.declare({ object: 'mmwx', method: 'snapshot', expect: {} });
const icons = {home:'M3 11l9-8 9 8v10h-6v-7H9v7H3z',menu:'M3 5h18M3 12h18M3 19h18',pulse:'M2 12h5l3-9 4 18 3-9h5',pc:'M3 4h18v13H3zM12 17v4M7 21h10',cpu:'M5 5h14v14H5zM9 9h6v6H9zM8 2v3m8-3v3M8 19v3m8-3v3M2 8h3m-3 8h3M19 8h3m-3 8h3',globe:'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M2 12h20M12 2Q3 12 12 22Q21 12 12 2',down:'M12 3v17m-7-7 7 7 7-7',up:'M12 21V4m-7 7 7-7 7 7',link:'M9 15l6-6M7 10l-3 3a5 5 0 0 0 7 7l3-3M10 7l3-3a5 5 0 0 1 7 7l-3 3',net:'M9 2h6v6H9zM2 16h6v6H2zM16 16h6v6h-6zM12 8v4M5 16v-4h14v4',star:'M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z'};
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>';

const dash = '—';
const speed = v => v == null ? dash : v < 125000 ? (v * .008).toFixed(1) + ' Kbps' : (v * .000008).toFixed(2) + ' Mbps';
function bytes(v) {
    if (v == null) return dash;
    let i = 0;
    while (v >= 1024 && i < 4) { v /= 1024; i++; }
    return v.toFixed(i ? 1 : 0) + ' ' + ['B','KiB','MiB','GiB','TiB'][i];
}
function rows(node, values) {
    node.replaceChildren(...values.map(([k,v]) => {
        const row = E('div', { class: 'row' }, [E('small'), E('b')]);
        row.firstChild.textContent = k;
        row.lastChild.textContent = v == null || v === '' ? dash : v;
        return row;
    }));
}
function addressType(ip) {
    if (!ip) return dash;
    const [a,b] = ip.split('.').map(Number);
    if (a === 100 && b >= 64 && b < 128) return '共享地址';
    if (a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168)) return '私有地址';
    if (a === 169 && b === 254) return '链路本地';
    return 'IPv4';
}

function draw(svg, data, period) {
    const w = svg.clientWidth, h = svg.clientHeight - 26;
    if (w < 100 || h < 50) return;
    const from = period === 0 ? data.now - 900 : period === 1 ? data.midnight : data.now - 604800;
    let list = (period ? data.series : data.recent).filter(r => r[0] >= from);
    if (period && list.length < 2) list = data.recent.filter(r => r[0] >= from);
    const start = Math.max(from, Math.min(data.now-60, list[0]?.[0] ?? from));
    const max = Math.max(1, ...list.flatMap(r => r.slice(1).map(v => v * .000008)));
    const ceiling = Math.ceil(max * 1.1);
    const x = t => 45 + (w - 58) * (t - start) / Math.max(1, data.now - start);
    const y = v => h - (h - 12) * v / ceiling;
    const parts = [];
    function shape(tag, attrs, text) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const k in attrs) el.setAttribute(k, attrs[k]);
        if (text != null) el.textContent = text;
        parts.push(el);
    }
    for (let i=0; i<=4; i++) {
        const val = ceiling*i/4, py = y(val);
        shape('path', { stroke:'#e2e8ef', 'stroke-dasharray':'3 5', d:'M45 '+py+'H'+w });
        shape('text', { x:1, y:py+4 }, +val.toFixed(2));
    }
    const ticks = w > 450 ? 5 : 2;
    for (let i=0; i<=ticks; i++) {
        const t = start + (data.now-start)*i/ticks;
        const date = new Date(t*1000);
        const label = data.now-start >= 86400 ? (date.getMonth()+1)+'/'+date.getDate() :
            date.toTimeString().slice(0, data.now-start < 300 ? 8 : 5);
        shape('text', { x:x(t), y:h+20, 'text-anchor':i===0?'start':i===ticks?'end':'middle' }, label);
    }
    if (list.length < 2) shape('text',{ x:w/2, y:h/2,'text-anchor':'middle' }, list.length ? '正在累积采样点' : '暂无采样数据');
    ['#ea8550','#1688a2'].forEach((color,j) => {
        let path = '', last = null;
        for (const [t,rx,tx] of list) {
            const px=x(t), py=y((j ? tx : rx)*.000008);
            path += (!last || t-last > (period ? 1850 : 14) ? 'M' : 'L') + px+' '+py+' ';
            last = t;
        }
        shape('path',{d:path,stroke:color,'stroke-width':2.4,fill:'none'});
        if (list.length) shape('circle',{cx:x(last),cy:y(list[list.length-1][j+1]*.000008),r:3,fill:color});
    });
    svg.replaceChildren(...parts);
}

return view.extend({
    handleSaveApply: null, handleSave: null, handleReset: null,
    render() {
        const host = E('div', { id:'mmwx-home' });
        const root = host.attachShadow({mode:'open'});
        const $ = sel => root.querySelector(sel);
        // Only static markup here. All router and client strings go through textContent.
        root.innerHTML = `<main>
<header><div><h1>家庭网络</h1><small></small></div><button>重启路由器</button></header>
<div id="notice" role="status">正在读取路由器状态…</div>
<div class="status" hidden><span><i class="dot"></i><b></b></span><span></span><span></span></div>
<section class="metrics"></section><section class="grid">
<article><div class="row"><h2><i data-i="pulse"></i>实时流量</h2><div class="tabs"><button class="on">15 分钟</button><button>今天</button><button>7 天</button></div></div><div class="legend"><span>下载</span><span>上传</span>Mbps</div><svg id="plot" role="img" aria-label="上传和下载速率趋势"></svg></article>
<article><div class="row"><h2><i data-i="globe"></i>上网信息</h2><em></em></div><div class="info" id="wan"></div></article>
<article><div class="row"><h2><i data-i="pc"></i>客户端 <em id="online"></em></h2><button id="more" hidden>查看全部</button></div><div class="thead"><span>设备</span><span>下载</span><span>上传</span><span>今日累计</span></div><div id="clients"></div></article>
<article class="resources"><h2><i data-i="cpu"></i>路由器状态</h2><div id="meters"></div><div class="row"><em id="tcp"></em></div></article></section>
<small>客户端按近期活跃的 IPv4 邻居统计，流量约每 30 秒更新。今日累计从零点或采集启动时起算。</small>
<dialog><div class="row"><h2></h2><button>关闭</button></div><div class="info"></div></dialog>
</main>`;
        const css = E('link',{rel:'stylesheet',href:L.env.resource + '/../mmwx/dashboard.css?v=8'});
        root.prepend(css);
        root.querySelectorAll('[data-i]').forEach(i => { i.outerHTML=icon(i.dataset.i); });
        $('header button').onclick = () => location.assign(L.url('admin','system','reboot'));
        const dialog = $('dialog');
        $('dialog button').onclick = () => dialog.close();
        const cards = [
            ['down','下载速率','#d56726','#ffdbbf'],['up','上传速率','#097e99','#bde8f6'],
            ['link','连接数','#303f59','#e1d7fe'],['net','WAN 地址','#15803d','#bcf4cb']
        ].map(([i,title,c,t]) => {
            const el = E('article',{class:'metric'});
            el.style.setProperty('--c',c);
            el.style.setProperty('--t',t);
            el.innerHTML = '<label>'+icon(i)+'<span>'+title+'</span></label><strong>—</strong><small></small>';
            $('.metrics').append(el);
            return el;
        });
        function metric(i,value,note) {
            cards[i].querySelector('strong').textContent = value ?? dash;
            cards[i].querySelector('small').textContent = note;
        }
        let data, period = 0, all = false, stamp, unchanged = 0, pending = false;
        function clients() {
            const items = data.devices;
            $('#online').textContent = '活跃 '+items.length;
            $('#more').hidden = items.length <= 4;
            $('#more').textContent = all ? '收起' : '查看全部';
            const list = $('#clients');
            const keep = new Set();
            for (const item of items.slice(0, all ? items.length : 4)) {
                const name = item.name || item.ip;
                const down = speed(item.rate?.[0]), up = speed(item.rate?.[1]), sum = bytes(item.bytes);
                let b = Array.from(list.children).find(el=>el.dataset.mac===item.mac);
                if (!b) {
                    b = E('button',{class:'device','data-mac':item.mac});
                    b.innerHTML = '<span><b></b><small></small></span><span></span><span></span><span></span>';
                    list.append(b);
                }
                keep.add(b);
                b.querySelector('b').textContent = item.name || '未命名设备';
                b.querySelector('small').textContent = item.ip;
                [down,up,sum].forEach((v,i)=>{ b.children[i+1].textContent=v; });
                b.onclick = () => {
                    $('dialog h2').textContent = name;
                    rows($('dialog .info'),[['IPv4',item.ip],['MAC',item.mac],['下载',down],['上传',up],['今日累计',sum]]);
                    dialog.showModal();
                };
            }
            Array.from(list.children).forEach(b=>{ if (!keep.has(b)) b.remove(); });
        }

        function meter(name, val, desc, color) {
            const node=E('div');
            node.innerHTML='<div class="row"><b></b><small></small></div><div class="meter"><div></div></div>';
            node.querySelector('b').textContent=name+'　'+(val==null ? dash : Math.round(val)+(name==='温度'?' °C':'%'));
            node.querySelector('small').textContent=desc;
            const bar=node.querySelector('.meter div');
            bar.style.width=Math.max(0,Math.min(100,val || 0))+'%';
            bar.style.background=color;
            return node;
        }
        function usage(name,pair,color) {
            return meter(name,pair?.[1] ? 100*pair[0]/pair[1] : null,
                pair ? bytes(pair[0])+' / '+bytes(pair[1]) : '',color);
        }
        function update(d) {
            data=d;
            const wan=d.wan;
            $('h1').textContent=(d.hostname || 'OpenWrt')+' · 家庭网络';
            $('header small').textContent=d.release || '';
            const status=$('.status');
            status.hidden=false;
            status.classList.toggle('off',!wan.up);
            status.querySelector('b').textContent=wan.up?'WAN 已连接':wan.up===false?'WAN 未连接':'未识别 WAN';
            status.children[1].textContent=d.devices.length+' 台活跃设备';
            status.children[2].textContent=d.uptime==null?'':'已运行 '+Math.floor(d.uptime/86400)+' 天 '+Math.floor(d.uptime%86400/3600)+' 小时 '+Math.floor(d.uptime%3600/60)+' 分钟';
            metric(0,speed(d.rate?.[0]),'WAN 接收速率');
            metric(1,speed(d.rate?.[1]),'WAN 发送速率');
            metric(2,d.count,d.limit && d.count!=null?'上限 '+d.limit+' · 已用 '+(100*d.count/d.limit).toFixed(1)+'%':'连接跟踪');
            const nat={'full-cone':'NAT 1','restricted':'NAT 2','port-restricted':'NAT 3','symmetric':'NAT 4'}[d.nat];
            cards[3].querySelector('label span').textContent=nat?'NAT 类型':'WAN 地址';
            metric(3,nat || addressType(wan.ip),wan.ip || '无 IPv4 地址');
            $('#wan').previousElementSibling.querySelector('em').textContent=(wan.proto || dash).toUpperCase();
            rows($('#wan'),[['WAN IPv4',wan.ip],['默认网关',wan.gateway],['网关延迟',d.latency==null?dash:d.latency+' ms'],
                ['DNS 服务器',wan.dns.join('　')],['IPv6',wan.ipv6],['接入接口',wan.dev]]);
            $('#meters').replaceChildren(meter('CPU',d.load,'','#1688a2'),usage('内存',d.memory,'#15803d'),
                usage('存储',d.disk,'#8e82bd'),meter('温度',d.temps,'','#ea8550'));
            $('#tcp').textContent='TCP 拥塞控制：'+(d.congestion || dash);
            clients();
            draw($('#plot'),data,period);
        }
        $('#more').onclick=()=>{ if (data) {all=!all;clients();} };
        root.querySelectorAll('.tabs button').forEach((b,i)=>{
            b.onclick=()=>{
                $('.tabs .on').classList.remove('on');
                b.classList.add('on');
                period=i;
                if (data) draw($('#plot'),data,period);
            };
        });
        const observer=new ResizeObserver(()=>{ if(data) draw($('#plot'),data,period); });
        observer.observe($('#plot'));
        async function refresh() {
            if (!host.isConnected) { poll.remove(refresh); observer.disconnect(); return; }
            if (document.hidden || pending) return;
            pending=true;
            try {
                const d=await snapshot();
                if (!d.now) throw new Error('empty');
                unchanged=stamp===d.now ? unchanged+1 : 0;
                stamp=d.now;
                $('#notice').textContent=unchanged>=3?'采集已暂停，以下为最后一次记录。':'';
                update(d);
            } catch (e) {
                $('#notice').textContent=data?'暂时无法刷新，以下为上次记录。':'暂无数据，请检查 mmwx-dashboard 服务和 LuCI 登录权限。';
            } finally {
                pending=false;
            }
        }
        poll.add(refresh,5);
        requestAnimationFrame(refresh);
        return host;
    }
});
