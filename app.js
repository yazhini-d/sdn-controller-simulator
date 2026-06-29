import { Host, Switch, Link, Packet, FlowRule } from './network.js';
import { SDNController } from './controller.js';

class SimulationEngine {
    constructor() {
        this.canvas = document.getElementById('topology-canvas');
        this.ctx = this.canvas.getContext('2d');
        
        // Simulation Entities
        this.nodes = [];
        this.hosts = [];
        this.switches = [];
        this.links = [];
        this.packets = [];
        this.controller = new SDNController();
        
        // State parameters
        this.speed = 1.0;
        this.isPaused = false;
        this.selectedSwitch = null;
        this.draggedNode = null;
        this.dragOffset = { x: 0, y: 0 };
        this.currentScenario = 'reactive-routing';
        this.trafficTimers = [];
        
        // Stats
        this.latencyHistory = [];
        this.avgLatency = 1.5; // in ms
        this.totalDataPacketsSent = 0;
        this.totalDataPacketsArrived = 0;
        
        // Log filters
        this.activeFilter = 'all';
        
        this.init();
    }

    init() {
        this.setupCanvas();
        this.createTopology();
        this.setupEventListeners();
        this.resetStats();
        
        // Register hosts in controller IP routing table
        this.controller.registerHosts(this.hosts);
        
        // Start animation frame loop
        this.lastTime = performance.now();
        requestAnimationFrame((t) => this.tick(t));
        
        this.log("System Initialized. OpenFlow 1.3 switch handshakes successful. Controller listening...", "control");
    }

    setupCanvas() {
        const resize = () => {
            const rect = this.canvas.parentElement.getBoundingClientRect();
            this.canvas.width = rect.width;
            this.canvas.height = rect.height;
        };
        resize();
        window.addEventListener('resize', resize);
    }

    createTopology() {
        this.nodes = [];
        this.hosts = [];
        this.switches = [];
        this.links = [];
        this.packets = [];

        // 1. Create Controller
        // Centered at the top
        this.controllerNode = {
            id: 'C1',
            name: 'SDN Controller C1',
            type: 'controller',
            x: 0, // Will align dynamically
            y: 70
        };
        this.nodes.push(this.controllerNode);

        // 2. Create Switches S1 - S5
        // S1 (Ingress), S2 (Upper route), S3 (Lower route), S4 (Egress), S5 (DDoS Zombie switch)
        const s1 = new Switch('S1', 'Switch S1', 250, 240);
        const s2 = new Switch('S2', 'Switch S2', 450, 150);
        const s3 = new Switch('S3', 'Switch S3', 450, 330);
        const s4 = new Switch('S4', 'Switch S4', 650, 240);
        const s5 = new Switch('S5', 'Switch S5', 550, 410);
        
        this.switches = [s1, s2, s3, s4, s5];
        this.nodes.push(...this.switches);

        // 3. Create Hosts H1 - H6
        // H1, H2 on S1. H3, H4 on S4. H5, H6 on S5.
        const h1 = new Host('H1', 'Host H1', '00:00:00:00:00:01', '10.0.0.1', 110, 180, 'S1', 1);
        const h2 = new Host('H2', 'Host H2 (Server)', '00:00:00:00:00:02', '10.0.0.2', 110, 300, 'S1', 2);
        const h3 = new Host('H3', 'Host H3', '00:00:00:00:00:03', '10.0.0.3', 790, 180, 'S4', 3);
        const h4 = new Host('H4', 'Host H4', '00:00:00:00:00:04', '10.0.0.4', 790, 300, 'S4', 4);
        const h5 = new Host('H5', 'Host H5', '00:00:00:00:00:05', '10.0.0.5', 400, 480, 'S5', 3);
        const h6 = new Host('H6', 'Host H6', '00:00:00:00:00:06', '10.0.0.6', 700, 480, 'S5', 4);

        this.hosts = [h1, h2, h3, h4, h5, h6];
        this.nodes.push(...this.hosts);

        // Map switch ports to neighbor host IDs
        s1.ports[1] = 'H1';
        s1.ports[2] = 'H2';
        s4.ports[3] = 'H3';
        s4.ports[4] = 'H4';
        s5.ports[3] = 'H5';
        s5.ports[4] = 'H6';

        // 4. Create Physical Links
        // Host links
        this.links.push(new Link('L_H1_S1', 'H1', 'S1', 0, 1, 100, 1));
        this.links.push(new Link('L_H2_S1', 'H2', 'S1', 0, 2, 100, 1));
        this.links.push(new Link('L_H3_S4', 'H3', 'S4', 0, 3, 100, 1));
        this.links.push(new Link('L_H4_S4', 'H4', 'S4', 0, 4, 100, 1));
        this.links.push(new Link('L_H5_S5', 'H5', 'S5', 0, 3, 100, 1));
        this.links.push(new Link('L_H6_S5', 'H6', 'S5', 0, 4, 100, 1));

        // Switch to Switch trunk links (Inter-switch topology)
        // Link capacity: 10 Gbps (10000 Mbps) or 100 Mbps. Let's make it 100Mbps for easier load visualization.
        this.links.push(new Link('L_S1_S2', 'S1', 'S2', 3, 1, 100, 10)); // S1 Port 3 connect to S2 Port 1
        this.links.push(new Link('L_S1_S3', 'S1', 'S3', 4, 1, 100, 15)); // S1 Port 4 connect to S3 Port 1
        this.links.push(new Link('L_S2_S4', 'S2', 'S4', 2, 1, 100, 10)); // S2 Port 2 connect to S4 Port 1
        this.links.push(new Link('L_S3_S4', 'S3', 'S4', 2, 2, 100, 15)); // S3 Port 2 connect to S4 Port 2
        
        this.links.push(new Link('L_S3_S5', 'S3', 'S5', 3, 1, 100, 5));  // S3 Port 3 connect to S5 Port 1
        this.links.push(new Link('L_S5_S4', 'S5', 'S4', 2, 5, 100, 10)); // S5 Port 2 connect to S4 Port 5

        // Map Switch ports to Switches neighbors
        s1.ports[3] = 'S2';
        s1.ports[4] = 'S3';
        s2.ports[1] = 'S1';
        s2.ports[2] = 'S4';
        s3.ports[1] = 'S1';
        s3.ports[2] = 'S4';
        s3.ports[3] = 'S5';
        s4.ports[1] = 'S2';
        s4.ports[2] = 'S3';
        s4.ports[5] = 'S5';
        s5.ports[1] = 'S3';
        s5.ports[2] = 'S4';

        // Layout centering
        this.alignControllerPosition();
    }

    alignControllerPosition() {
        // Position controller in the center dynamically based on canvas size
        this.controllerNode.x = this.canvas.width / 2;
    }

    setupEventListeners() {
        // UI speed slider
        const slider = document.getElementById('speed-slider');
        const speedVal = document.getElementById('speed-val');
        slider.addEventListener('input', (e) => {
            this.speed = parseFloat(e.target.value);
            speedVal.innerText = `${this.speed.toFixed(1)}x`;
        });

        // Play/Pause button
        const btnPause = document.getElementById('btn-pause');
        btnPause.addEventListener('click', () => {
            this.isPaused = !this.isPaused;
            btnPause.innerText = this.isPaused ? 'Resume' : 'Pause';
            btnPause.className = this.isPaused ? 'btn btn-primary' : 'btn btn-secondary';
        });

        // Reset button
        document.getElementById('btn-reset').addEventListener('click', () => {
            this.resetSimulation();
        });

        // Tab Switching
        const tabBtns = document.querySelectorAll('.tab-btn');
        tabBtns.forEach(btn => {
            btn.addEventListener('click', (e) => {
                tabBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                
                const targetTab = btn.getAttribute('data-tab');
                document.getElementById('tab-scenarios').classList.add('hidden');
                document.getElementById('tab-traffic').classList.add('hidden');
                document.getElementById(`tab-${targetTab}`).classList.remove('hidden');
            });
        });

        // Scenarios Details Configuration
        const scenarioSelect = document.getElementById('scenario-select');
        scenarioSelect.addEventListener('change', (e) => {
            this.selectScenario(e.target.value);
        });

        document.getElementById('btn-trigger-scenario').addEventListener('click', () => {
            this.executeScenario();
        });

        // Traffic generation
        document.getElementById('btn-send-traffic').addEventListener('click', () => {
            this.injectCustomTraffic();
        });

        document.getElementById('btn-stop-traffic').addEventListener('click', () => {
            this.stopAllTraffic();
        });

        // Log filters
        const filterBtns = document.querySelectorAll('.filter-btn');
        filterBtns.forEach(btn => {
            btn.addEventListener('click', (e) => {
                filterBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.activeFilter = btn.getAttribute('data-filter');
                this.applyLogFilter();
            });
        });

        document.getElementById('btn-clear-logs').addEventListener('click', () => {
            document.getElementById('console-output').innerHTML = '';
        });

        // DDoS alert banner dismiss
        document.getElementById('btn-dismiss-alert').addEventListener('click', () => {
            document.getElementById('alert-banner').classList.add('hidden');
        });

        // Mouse Drag / Node Selection logic on Canvas
        this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
        this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.canvas.addEventListener('mouseup', () => this.handleMouseUp());
    }

    resetStats() {
        this.totalDataPacketsSent = 0;
        this.totalDataPacketsArrived = 0;
        this.avgLatency = 1.5;
        this.latencyHistory = [];
        this.updateStatsUI();
    }

    updateStatsUI() {
        document.getElementById('rules-stat').innerText = this.controller.rulesInstalledCount;
        document.getElementById('packet-in-stat').innerText = `${this.controller.lastSecondPacketIn.toFixed(0)}/s`;
        document.getElementById('latency-stat').innerText = `${this.avgLatency.toFixed(1)} ms`;
        
        const cpu = this.controller.cpuLoad;
        document.getElementById('cpu-stat').innerText = `${cpu.toFixed(1)}%`;
        const cpuBar = document.getElementById('cpu-bar');
        cpuBar.style.width = `${cpu}%`;
        if (cpu > 70) {
            cpuBar.style.backgroundColor = 'var(--color-danger)';
        } else if (cpu > 40) {
            cpuBar.style.backgroundColor = 'var(--color-warning)';
        } else {
            cpuBar.style.backgroundColor = 'var(--color-switch)';
        }
    }

    resetSimulation() {
        this.stopAllTraffic();
        this.controller.reset();
        this.switches.forEach(s => {
            s.flowTable.clear();
            s.buffer.clear();
            s.packetsProcessed = 0;
            s.isInspected = false;
        });
        this.hosts.forEach(h => {
            h.isZombie = false;
            h.activeTraffic = false;
        });
        this.links.forEach(l => {
            l.status = 'active';
            l.load = 0;
            l.bitsPerSec = 0;
            l.activeTrafficCount = 0;
        });
        this.packets = [];
        
        this.selectedSwitch = null;
        document.getElementById('inspector-content').classList.add('hidden');
        document.getElementById('switch-placeholder-msg').classList.remove('hidden');
        document.getElementById('selected-switch-badge').innerText = 'No Switch Selected';
        document.getElementById('selected-switch-badge').classList.remove('active');
        
        document.getElementById('alert-banner').classList.add('hidden');
        
        this.resetStats();
        this.log("Simulation environment reset to defaults. Flow tables cleared.", "control");
        
        // Re-register hosts
        this.controller.registerHosts(this.hosts);
        
        // Re-inject default select scenario description
        this.selectScenario(document.getElementById('scenario-select').value);
    }

    // Scenarios Configurations
    selectScenario(scId) {
        this.currentScenario = scId;
        const titleEl = document.getElementById('scenario-title');
        const descEl = document.getElementById('scenario-desc');
        const stepsEl = document.getElementById('scenario-steps-list');
        
        switch (scId) {
            case 'reactive-routing':
                titleEl.innerText = "1. Reactive Flow Rule Installation";
                descEl.innerText = "Demonstrates standard OpenFlow 1.3 Reactive Flow Routing. When a packet enters an OpenFlow switch and misses all flow table rules, the switch buffers the packet and sends an OFPT_PACKET_IN message to the controller. The controller computes the path using Dijkstra and pushes FLOW_MOD messages to install rules. Subsequent packets of this flow bypass the controller entirely.";
                stepsEl.innerHTML = `
                    <li>Click <b>Start Scenario</b> to inject a single TCP packet from H1 to H4.</li>
                    <li>Observe the purple control message trace (Packet-In to C1, followed by Flow-Mod rules being pushed to S1, S2, and S4).</li>
                    <li>Click on <b>Switch S1</b> to inspect the installed rules. Note the 15-second idle timeout countdown.</li>
                    <li>If you inject another packet within 15 seconds, it will route instantly without calling the controller.</li>
                `;
                break;
            case 'link-failure':
                titleEl.innerText = "2. Link Failure & Dynamic Routing";
                descEl.innerText = "SDN controllers dynamically repair routing paths. When an active trunk link fails, switches at both ends send an OFPT_PORT_STATUS message to the controller. The controller re-calculates the shortest path using the updated topology and dynamically re-routes active data streams through available backup links.";
                stepsEl.innerHTML = `
                    <li>Click <b>Start Scenario</b> to start a continuous TCP flow from H1 to H4 via the upper path (S1-S2-S4).</li>
                    <li>Wait a few seconds, then <b>click on the active link S1-S2</b> in the network diagram to break it.</li>
                    <li>Watch the link turn red (Failed). S1 sends a Port-Status update to the Controller.</li>
                    <li>The controller immediately wipes out obsolete routing rules and pushes new flow rules to steer packets through the backup path S1-S3-S4. Traffic resumes dynamically!</li>
                    <li>Click the link again to repair it.</li>
                `;
                break;
            case 'firewall':
                titleEl.innerText = "3. Security Firewall (Access Control)";
                descEl.innerText = "SDN controllers can act as highly responsive security firewalls. Legitimate traffic flows freely. When a firewall rule is applied (e.g. blocking Host H3 from talking to Host H2), the controller proactively installs top-priority DROP flow rules at edge switches, blocking unauthorized traffic at the network edge.";
                stepsEl.innerHTML = `
                    <li>Click <b>Start Scenario</b> to inject regular ping packets from H3 to H2. Note they are delivered successfully.</li>
                    <li>The scenario automatically applies a firewall block rule: <code>10.0.0.3 (H3) ➔ 10.0.0.2 (H2) [DROP]</code>.</li>
                    <li>Observe subsequent ping packets hitting Switch S4 and dissolving in a red glow.</li>
                    <li>Inspect <b>Switch S4</b> to see the dynamic block rule: <code>Match: ip_src=10.0.0.3, ip_dst=10.0.0.2 Actions: DROP</code>.</li>
                `;
                break;
            case 'load-balancing':
                titleEl.innerText = "4. Dynamic Load Balancing";
                descEl.innerText = "Modern SDN controllers monitor link bandwidth utilization. If multiple paths connect two segments, the controller evaluates link loads dynamically. It routes new network connections through under-utilized links (splitting traffic) to prevent congestion bottlenecks.";
                stepsEl.innerHTML = `
                    <li>Click <b>Start Scenario</b> to initiate a high-bandwidth continuous UDP stream from H1 to H4. The controller routes it via path S1-S2-S4.</li>
                    <li>Watch the load indicators on the links. The link S1-S2 load rises past 70%.</li>
                    <li>The controller detects congestion. Now, the scenario triggers a second connection from H2 to H4.</li>
                    <li>Because S1-S2 is saturated, the controller's Dijkstra routing weights penalize path S1-S2, and it dynamically installs rules routing H2's flow via the under-utilized path S1-S3-S4.</li>
                `;
                break;
            case 'ddos-mitigation':
                titleEl.innerText = "5. DDoS Detection & Dynamic Mitigation";
                descEl.innerText = "In a Distributed Denial of Service (DDoS) attack, compromised nodes (zombies) flood the network with packets containing randomized spoofed source IP addresses. The edge switches trigger a massive surge of OFPT_PACKET_IN messages, threatening controller stability. The controller detects this anomaly and dynamically shuts down the ingress switch port.";
                stepsEl.innerHTML = `
                    <li>Click <b>Start Scenario</b>. First, H1 communicates normally with H2 (Web Server).</li>
                    <li>Compromised Host H5 launches a high-rate DDoS flood targeting H2. H5 randomizes its IP to bypass IP filters.</li>
                    <li>Watch the controller's Packet-In rate and CPU usage spike. An alarm triggers!</li>
                    <li>The controller dynamically identifies S5 Port 3 as the source of the traffic storm. It instantly installs a port block rule: <code>Match: in_port=3 Actions: DROP</code> at S5.</li>
                    <li>The attack is blocked at the source switch. H5 turns red (Blocked). Legit traffic from H1 to H2 continues running smoothly.</li>
                `;
                break;
        }
    }

    executeScenario() {
        this.stopAllTraffic();
        this.resetSimulation();
        
        switch (this.currentScenario) {
            case 'reactive-routing':
                this.log("Scenario: Starting Reactive Flow Rule Installation demonstration...", "control");
                // Send H1 to H4 ping packet
                this.injectPacket('H1', 'H4', 'TCP', 80, 'single');
                break;
            case 'link-failure':
                this.log("Scenario: Starting Link Failure & Recovery demonstration...", "control");
                // Start a continuous TCP flow from H1 to H4
                this.injectPacket('H1', 'H4', 'TCP', 80, 'continuous');
                this.log("TIPS: Click on link S1-S2 in the canvas to simulate a physical break!", "warning");
                break;
            case 'firewall':
                this.log("Scenario: Starting Security Firewall demonstration...", "control");
                // Start H3 to H2 ping flow
                this.injectPacket('H3', 'H2', 'ICMP', 0, 'continuous');
                
                // Set firewall rule on the controller after 4 seconds
                const timer = setTimeout(() => {
                    this.controller.firewallEnabled = true;
                    this.controller.addFirewallRule('10.0.0.3', '10.0.0.2', 'DROP');
                    this.log("[FIREWALL POLICY ADDED] Rule: Block Host 10.0.0.3 (H3) to 10.0.0.2 (H2). Installing rule...", "control");
                }, 4000);
                this.trafficTimers.push(timer);
                break;
            case 'load-balancing':
                this.log("Scenario: Starting Dynamic Load Balancing demonstration...", "control");
                this.controller.loadBalancerEnabled = true;
                
                // Heavy UDP stream from H1 to H4
                this.injectPacket('H1', 'H4', 'UDP', 5001, 'burst');
                
                // Wait 4 seconds for links to saturate, then start H2 to H4 stream
                const timer2 = setTimeout(() => {
                    this.log("Link S1-S2 load is high. Injecting second flow from H2 to H4...", "warning");
                    this.injectPacket('H2', 'H4', 'TCP', 80, 'continuous');
                }, 4000);
                this.trafficTimers.push(timer2);
                break;
            case 'ddos-mitigation':
                this.log("Scenario: Starting DDoS Detection & Mitigation demonstration...", "control");
                this.controller.ddosMitigationEnabled = true;
                
                // Normal HTTP flow H1 to H2 (Web Server)
                this.injectPacket('H1', 'H2', 'TCP', 80, 'continuous');
                
                // Start DDoS flood from H5 after 3 seconds
                const timer3 = setTimeout(() => {
                    this.log("COMPROMISED HOST (H5) launching DDoS attack flood on Server H2 (10.0.0.2)...", "alarm");
                    this.injectPacket('H5', 'H2', 'TCP', 80, 'ddos');
                }, 3000);
                this.trafficTimers.push(timer3);
                break;
        }
    }

    injectCustomTraffic() {
        const srcId = document.getElementById('traffic-src').value;
        const dstId = document.getElementById('traffic-dst').value;
        const proto = document.getElementById('traffic-proto').value;
        const mode = document.getElementById('traffic-rate').value;

        if (srcId === dstId) {
            this.log("Error: Source and Destination hosts must be different.", "alarm");
            return;
        }

        this.injectPacket(srcId, dstId, proto, proto === 'ICMP' ? 0 : 80, mode);
        
        document.getElementById('btn-send-traffic').classList.add('hidden');
        document.getElementById('btn-stop-traffic').classList.remove('hidden');
    }

    injectPacket(srcId, dstId, proto, port, mode) {
        const srcHost = this.hosts.find(h => h.id === srcId);
        const dstHost = this.hosts.find(h => h.id === dstId);
        if (!srcHost || !dstHost) return;

        srcHost.activeTraffic = true;

        const createAndSend = (isDDoS = false) => {
            let srcIp = srcHost.ip;
            let srcMac = srcHost.mac;
            
            // In DDoS mode, spoof random IPs and MACs
            if (isDDoS) {
                const randOct1 = Math.floor(Math.random() * 220) + 1;
                const randOct2 = Math.floor(Math.random() * 254);
                const randOct3 = Math.floor(Math.random() * 254);
                const randOct4 = Math.floor(Math.random() * 254);
                srcIp = `${randOct1}.${randOct2}.${randOct3}.${randOct4}`;
                
                const hexDigits = "0123456789abcdef";
                let mac = "00:";
                for (let i = 0; i < 5; i++) {
                    mac += hexDigits.charAt(Math.floor(Math.random() * 16));
                    mac += hexDigits.charAt(Math.floor(Math.random() * 16));
                    if (i < 4) mac += ":";
                }
                srcMac = mac;
            }

            const pkt = new Packet({
                type: 'data',
                srcNodeId: srcHost.id,
                dstNodeId: dstHost.id,
                srcMac: srcMac,
                dstMac: dstHost.mac,
                srcIp: srcIp,
                dstIp: dstHost.ip,
                protocol: proto,
                l4Port: port,
                size: proto === 'UDP' ? 1024 : 64, // UDP packets represent video/heavy streams
                path: [srcHost.id, srcHost.connectedSwitch], // Initialize with host-to-switch path segment
                speed: 2.2
            });

            this.packets.push(pkt);
            this.totalDataPacketsSent++;
            
            // Visual link load calculations
            const key = `L_${srcHost.id}_${srcHost.connectedSwitch}`;
            const link = this.links.find(l => l.id === key);
            if (link) {
                link.activeTrafficCount++;
            }
        };

        if (mode === 'single') {
            createAndSend();
            this.log(`Injected single ${proto} packet from ${srcHost.name} (${srcHost.ip}) ➔ ${dstHost.name} (${dstHost.ip})`, 'data');
        } else {
            let interval = 500; // continuous: 2 pkts/sec
            let isDDoS = false;
            
            if (mode === 'burst') {
                interval = 100; // 10 pkts/sec
            } else if (mode === 'ddos') {
                interval = 20; // 50 pkts/sec
                isDDoS = true;
            }

            this.log(`Started transmission (${mode}) from ${srcHost.name} ➔ ${dstHost.name}`, 'data');
            
            const timer = setInterval(() => {
                if (this.isPaused) return;
                createAndSend(isDDoS);
            }, interval);
            
            this.trafficTimers.push(timer);
        }
    }

    stopAllTraffic() {
        this.trafficTimers.forEach(timer => clearInterval(timer));
        this.trafficTimers = [];
        this.hosts.forEach(h => {
            h.activeTraffic = false;
        });
        
        document.getElementById('btn-send-traffic').classList.remove('hidden');
        document.getElementById('btn-stop-traffic').classList.add('hidden');
        this.log("All active traffic injectors terminated.", "data");
    }

    // Canvas Mouse Click & Inspector Updates
    handleMouseDown(e) {
        const mouseX = e.offsetX;
        const mouseY = e.offsetY;

        // Check if user clicked a node
        for (const n of this.nodes) {
            const dx = mouseX - n.x;
            const dy = mouseY - n.y;
            const radius = n.type === 'controller' ? 24 : 16;
            if (dx * dx + dy * dy < radius * radius) {
                if (n.type === 'switch') {
                    this.inspectSwitch(n.id);
                }
                this.draggedNode = n;
                this.dragOffset.x = mouseX - n.x;
                this.dragOffset.y = mouseY - n.y;
                return;
            }
        }

        // Check if user clicked a Switch-to-Switch Link to fail/restore it
        const clickThreshold = 5;
        for (const l of this.links) {
            // Only allow trunk link failures (switch-to-switch)
            if (l.src.startsWith('H') || l.dst.startsWith('H')) continue;
            
            const srcNode = this.nodes.find(n => n.id === l.src);
            const dstNode = this.nodes.find(n => n.id === l.dst);
            if (!srcNode || !dstNode) continue;

            const dist = this.getPointToLineDistance(mouseX, mouseY, srcNode.x, srcNode.y, dstNode.x, dstNode.y);
            if (dist < clickThreshold) {
                this.toggleLinkStatus(l);
                return;
            }
        }
    }

    handleMouseMove(e) {
        if (this.draggedNode) {
            this.draggedNode.x = e.offsetX - this.dragOffset.x;
            this.draggedNode.y = e.offsetY - this.dragOffset.y;
        }
    }

    handleMouseUp() {
        this.draggedNode = null;
    }

    getPointToLineDistance(x, y, x1, y1, x2, y2) {
        const A = x - x1;
        const B = y - y1;
        const C = x2 - x1;
        const D = y2 - y1;

        const dot = A * C + B * D;
        const lenSq = C * C + D * D;
        let param = -1;
        if (lenSq !== 0) param = dot / lenSq;

        let xx, yy;

        if (param < 0) {
            xx = x1;
            yy = y1;
        } else if (param > 1) {
            xx = x2;
            yy = y2;
        } else {
            xx = x1 + param * C;
            yy = y1 + param * D;
        }

        const dx = x - xx;
        const dy = y - yy;
        return Math.sqrt(dx * dx + dy * dy);
    }

    toggleLinkStatus(link) {
        const timestamp = new Date().toLocaleTimeString();
        if (link.status === 'active') {
            link.status = 'failed';
            link.load = 0;
            link.bitsPerSec = 0;
            this.log(`[${timestamp}] [PORT_STATUS] Link broken down: ${link.src} ➔ ${link.dst}. Alerting controller...`, "alarm");
            
            // Delete dynamic flow entries traversing this link from switch tables
            this.switches.forEach(sw => {
                const brokenPort = sw.getPortForNeighbor(link.src === sw.id ? link.dst : link.src);
                if (brokenPort !== null) {
                    sw.flowTable.rules = sw.flowTable.rules.filter(rule => {
                        const hasActionPort = rule.actions.some(a => a.type === 'output' && a.port === brokenPort);
                        return !hasActionPort;
                    });
                }
            });
        } else {
            link.status = 'active';
            this.log(`[${timestamp}] [PORT_STATUS] Link restored: ${link.src} ➔ ${link.dst}. Port state: UP.`, "control");
        }
        
        // Notify controller to flush its topology mapping
        this.controller.macTable.clear(); // Flush path cache to trigger Packet-In re-routing
    }

    inspectSwitch(swId) {
        this.switches.forEach(s => s.isInspected = false);
        const sw = this.switches.find(s => s.id === swId);
        if (!sw) return;

        sw.isInspected = true;
        this.selectedSwitch = sw;
        
        document.getElementById('switch-placeholder-msg').classList.add('hidden');
        document.getElementById('inspector-content').classList.remove('hidden');
        
        const badge = document.getElementById('selected-switch-badge');
        badge.innerText = sw.name;
        badge.classList.add('active');
        
        this.updateInspectorUI();
    }

    updateInspectorUI() {
        if (!this.selectedSwitch) return;
        
        const sw = this.selectedSwitch;
        document.getElementById('sw-rules-count').innerText = sw.flowTable.rules.length;
        document.getElementById('sw-packets-count').innerText = sw.packetsProcessed;
        
        const bufPercent = Math.min(100, Math.round((sw.buffer.size / 30) * 100));
        document.getElementById('sw-buffer-count').innerText = `${bufPercent}%`;
        
        const tbody = document.getElementById('flow-rules-body');
        tbody.innerHTML = '';
        
        if (sw.flowTable.rules.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" class="text-center" style="color: var(--text-muted)">No active flow rules. Static Table-Miss Default is Controller.</td></tr>`;
            return;
        }

        sw.flowTable.rules.forEach(rule => {
            const tr = document.createElement('tr');
            
            // Build match string
            let matchesHtml = '<div class="rule-match-list">';
            const m = rule.match;
            if (Object.keys(m).length === 0) {
                matchesHtml += `<span class="match-token special">Match: * (Any)</span>`;
            } else {
                if (m.in_port !== undefined) matchesHtml += `<span class="match-token">in_port=${m.in_port}</span>`;
                if (m.eth_src !== undefined) matchesHtml += `<span class="match-token">eth_src=${this.truncateMac(m.eth_src)}</span>`;
                if (m.eth_dst !== undefined) matchesHtml += `<span class="match-token">eth_dst=${this.truncateMac(m.eth_dst)}</span>`;
                if (m.ipv4_src !== undefined) matchesHtml += `<span class="match-token">ip_src=${m.ipv4_src}</span>`;
                if (m.ipv4_dst !== undefined) matchesHtml += `<span class="match-token">ip_dst=${m.ipv4_dst}</span>`;
                if (m.ip_proto !== undefined) matchesHtml += `<span class="match-token">proto=${m.ip_proto}</span>`;
            }
            matchesHtml += '</div>';

            // Build action string
            let actionsHtml = '';
            rule.actions.forEach(a => {
                if (a.type === 'output') actionsHtml += `<span class="action-token">output:port${a.port}</span> `;
                if (a.type === 'drop') actionsHtml += `<span class="action-token drop">DROP</span> `;
            });

            // Timeout display
            let timeoutText = 'Permanent';
            if (rule.idleTimeout > 0) {
                const idleRem = Math.max(0, Math.round(rule.idleTimeout - rule.idleAge));
                timeoutText = `Idle: ${idleRem}s`;
            }

            tr.innerHTML = `
                <td>${matchesHtml}</td>
                <td>${actionsHtml}</td>
                <td class="font-mono">${rule.packetCount}</td>
                <td class="font-mono">${this.formatBytes(rule.byteCount)}</td>
                <td class="font-mono" style="color: ${timeoutText.startsWith('Idle') ? 'var(--color-warning)' : 'inherit'}">${timeoutText}</td>
            `;

            tbody.appendChild(tr);
        });
    }

    truncateMac(mac) {
        // e.g. 00:00:00:00:00:01 -> ..00:01
        const parts = mac.split(':');
        return `..${parts[parts.length-2]}:${parts[parts.length-1]}`;
    }

    formatBytes(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    }

    // Logger
    log(message, type = 'data') {
        const consoleOut = document.getElementById('console-output');
        const timestamp = new Date().toLocaleTimeString();
        
        const entry = document.createElement('div');
        entry.className = `log-entry ${type}`;
        entry.innerHTML = `<span class="log-timestamp">${timestamp}</span>${message}`;
        
        consoleOut.appendChild(entry);
        consoleOut.scrollTop = consoleOut.scrollHeight;

        // Apply filters
        this.applyFilterToLog(entry);
    }

    applyLogFilter() {
        const entries = document.querySelectorAll('.log-entry');
        entries.forEach(entry => {
            this.applyFilterToLog(entry);
        });
    }

    applyFilterToLog(entry) {
        if (this.activeFilter === 'all') {
            entry.classList.remove('hidden');
        } else if (this.activeFilter === 'control') {
            if (entry.classList.contains('control')) {
                entry.classList.remove('hidden');
            } else {
                entry.classList.add('hidden');
            }
        } else if (this.activeFilter === 'data') {
            if (entry.classList.contains('data')) {
                entry.classList.remove('hidden');
            } else {
                entry.classList.add('hidden');
            }
        } else if (this.activeFilter === 'alarm') {
            if (entry.classList.contains('alarm')) {
                entry.classList.remove('hidden');
            } else {
                entry.classList.add('hidden');
            }
        }
    }

    // Visual OpenFlow Controls Triggers
    triggerDDoSAlert(switchId, port) {
        const banner = document.getElementById('alert-banner');
        const msg = document.getElementById('alert-message');
        msg.innerText = `⚠️ DDOS ATTACK ANOMALY: S5 Port ${port} storming Packet-Ins! Switch S5 has dynamically rate-limited port ${port} (DROP).`;
        banner.classList.remove('hidden');
    }

    triggerVisualFlood(sw, dataPacket) {
        // Find links connected to this switch
        this.links.forEach(l => {
            if (l.status === 'failed') return;
            
            let targetNodeId = null;
            if (l.src === sw.id) targetNodeId = l.dst;
            else if (l.dst === sw.id) targetNodeId = l.src;

            // Don't flood back to where packet arrived
            const incomingPort = sw.getPortForNeighbor(dataPacket.path[dataPacket.currentPathIndex - 1]);
            const linkPort = sw.getPortForNeighbor(targetNodeId);
            if (linkPort === incomingPort) return;

            if (targetNodeId) {
                const floodPkt = new Packet({
                    type: 'data',
                    srcNodeId: dataPacket.srcNodeId,
                    dstNodeId: dataPacket.dstNodeId,
                    srcMac: dataPacket.srcMac,
                    dstMac: dataPacket.dstMac,
                    srcIp: dataPacket.srcIp,
                    dstIp: dataPacket.dstIp,
                    protocol: dataPacket.protocol,
                    l4Port: dataPacket.l4Port,
                    size: dataPacket.size,
                    path: [sw.id, targetNodeId],
                    speed: 2.2
                });
                this.packets.push(floodPkt);
            }
        });
    }

    getPathFromSwitchToTarget(swId, dstIp) {
        const targetHostId = this.controller.ipTable.get(dstIp);
        const targetHost = this.hosts.find(h => h.id === targetHostId);
        if (!targetHost) return [];

        const targetSwitchLocation = this.controller.macTable.get(targetHost.mac);
        if (!targetSwitchLocation) return [];

        const allNodes = [...this.switches, ...this.hosts];
        const routeResult = dijkstra(allNodes, this.links, swId, targetSwitchLocation.switchId, this.switches);
        
        if (!routeResult) return [];
        // Complete path including final target host
        return [...routeResult.path.slice(1), targetHost.id];
    }

    routePacketAlongPath(packet, remainingPath) {
        packet.path = remainingPath;
        packet.currentPathIndex = 0;
        packet.progress = 0;
    }

    // MAIN PHYSICS/TICK LOOP
    tick(timestamp) {
        requestAnimationFrame((t) => this.tick(t));

        if (this.isPaused) {
            this.lastTime = timestamp;
            return;
        }

        const dt = (timestamp - this.lastTime) / 1000 * this.speed;
        this.lastTime = timestamp;

        this.updateNetworkState(dt);
        this.render();
    }

    updateNetworkState(dt) {
        // 1. Controller stats tick (CPU decay etc)
        this.controller.tick(dt);

        // 2. Decrement switch flow timeouts
        this.switches.forEach(sw => {
            const expiredRules = sw.flowTable.tick(dt);
            if (expiredRules.length > 0) {
                expiredRules.forEach(rule => {
                    const time = new Date().toLocaleTimeString();
                    this.log(`[${time}] [FLOW_EXPIRED] Rule ${rule.id} removed from Switch ${sw.id} due to Idle Timeout.`, 'control');
                    this.controller.rulesInstalledCount = Math.max(0, this.controller.rulesInstalledCount - 1);
                });
                if (this.selectedSwitch === sw) {
                    this.updateInspectorUI();
                }
            }
        });

        // 3. Update active packets positions
        for (let i = this.packets.length - 1; i >= 0; i--) {
            const p = this.packets[i];
            
            if (p.isArrived || p.isDropped) {
                this.packets.splice(i, 1);
                continue;
            }

            const nodes = p.getCurrentNodes();
            if (!nodes) {
                // Packet arrived at final node
                const finalNode = this.nodes.find(n => n.id === p.path[p.path.length - 1]);
                if (finalNode && finalNode.type === 'host') {
                    p.isArrived = true;
                    this.handlePacketArrival(p, finalNode);
                } else {
                    p.isDropped = true;
                }
                continue;
            }

            const srcNode = this.nodes.find(n => n.id === nodes.srcId);
            const dstNode = this.nodes.find(n => n.id === nodes.dstId);
            if (!srcNode || !dstNode) {
                p.isDropped = true;
                continue;
            }

            // Move packet progress
            // Compute travel duration based on link weight
            const linkKey = this.getLinkKey(srcNode.id, dstNode.id);
            const link = this.links.find(l => l.id === linkKey);
            
            // Check if link was broken while packet was travelling
            if (link && link.status === 'failed') {
                p.isDropped = true;
                this.log(`Packet dropped on broken path: ${srcNode.id} ➔ ${dstNode.id}`, 'alarm');
                continue;
            }

            let linkLatency = link ? link.latency : 5;
            // Scale velocity inversely with link latency (base latency 1ms = high speed)
            const speedFactor = 1 / (linkLatency * 0.1); 
            p.progress += dt * p.speed * speedFactor;

            // Compute visual coordinates along straight link line
            p.x = srcNode.x + (dstNode.x - srcNode.x) * p.progress;
            p.y = srcNode.y + (dstNode.y - srcNode.y) * p.progress;

            if (p.progress >= 1.0) {
                // Reached next node in path segment
                p.progress = 0;
                p.currentPathIndex++;
                
                // If it reached a switch, evaluate flow tables or trigger packet-in
                if (dstNode.type === 'switch') {
                    this.handleSwitchProcessing(p, dstNode);
                }
            }
        }

        // 4. Update link traffic load averages
        this.links.forEach(l => {
            const count = this.packets.filter(p => {
                const segment = p.getCurrentNodes();
                if (!segment) return false;
                return (segment.srcId === l.src && segment.dstId === l.dst) ||
                       (segment.srcId === l.dst && segment.dstId === l.src);
            }).length;

            l.activeTrafficCount = count;
            
            // Simulative byte computation based on packet count
            // Load ranges [0, 1.0]
            const targetLoad = Math.min(1.0, count * 0.15);
            l.load = l.load * 0.9 + targetLoad * 0.1; // Smooth transitions
        });

        // Update dashboards occasionally
        this.updateStatsUI();
        if (this.selectedSwitch) {
            this.updateInspectorUI();
        }
    }

    getLinkKey(n1, n2) {
        const link = this.links.find(l => 
            (l.src === n1 && l.dst === n2) || (l.src === n2 && l.dst === n1)
        );
        return link ? link.id : null;
    }

    handleSwitchProcessing(packet, sw) {
        sw.packetsProcessed++;
        
        // Control plane packets just enter the switch/controller directly
        if (packet.type === 'control') {
            if (packet.controlType === 'flow-mod') {
                // Flow mod control message reached switch: install flow rule (already done logically in controller, visual representation here)
                packet.isArrived = true;
            } else if (packet.controlType === 'packet-out') {
                // Packet out control message reached switch: release the original buffered data packet
                packet.isArrived = true;
                const nestedPkt = packet.controlPayload;
                
                // Route nested packet along the computed switch path
                const destIp = nestedPkt.dstIp;
                const remainingPath = [sw.id, ...this.getPathFromSwitchToTarget(sw.id, destIp)];
                
                nestedPkt.path = remainingPath;
                nestedPkt.currentPathIndex = 0;
                nestedPkt.progress = 0;
                
                this.packets.push(nestedPkt);
            }
            return;
        }

        // --- Data Plane Packet Processing ---
        const inPort = sw.getPortForNeighbor(packet.path[packet.currentPathIndex - 1]);
        const matchingRule = sw.flowTable.matchPacket(packet, inPort);

        if (matchingRule) {
            // Apply Actions
            const actions = matchingRule.actions;
            
            for (const action of actions) {
                if (action.type === 'output') {
                    const nextNodeId = sw.ports[action.port];
                    if (nextNodeId) {
                        packet.path = [sw.id, nextNodeId];
                        packet.currentPathIndex = 0;
                        packet.progress = 0;
                    } else {
                        packet.isDropped = true;
                    }
                } else if (action.type === 'drop') {
                    packet.isDropped = true;
                    this.log(`Switch ${sw.id} dynamically dropped packet from ${packet.srcIp} via Flow Rule DROP action.`, 'alarm');
                }
            }
        } else {
            // Table Miss: Send Packet-In to controller
            // Buffer packet visual representation
            packet.isDropped = true; // Delete original packet from path visually while controller is processing

            // Create OFPT_PACKET_IN control packet (Purple)
            const packetIn = new Packet({
                type: 'control',
                srcNodeId: sw.id,
                dstNodeId: 'C1',
                controlType: 'packet-in',
                controlPayload: packet, // Wrap original packet
                path: [sw.id, 'C1'],
                speed: 1.5
            });

            this.packets.push(packetIn);
            
            // Dispatch logic directly to controller
            setTimeout(() => {
                if (this.isPaused) return;
                this.controller.handlePacketIn(sw, packet, inPort, this);
            }, 100); // Small processing lag simulation
        }
    }

    handlePacketArrival(packet, host) {
        if (packet.type === 'control') return;
        
        this.totalDataPacketsArrived++;
        
        // Simulative latency computation based on hop count and link costs
        const lat = 1.0 + (packet.path.length * 0.15) + (Math.random() * 0.2);
        this.latencyHistory.push(lat);
        if (this.latencyHistory.length > 20) this.latencyHistory.shift();
        
        this.avgLatency = this.latencyHistory.reduce((a, b) => a + b, 0) / this.latencyHistory.length;

        // Visual flash or logs
        if (packet.protocol === 'ICMP') {
            this.log(`Reply from ${host.ip}: bytes=${packet.size} time=${this.avgLatency.toFixed(1)}ms TTL=64`, 'data');
        } else {
            this.log(`TCP connection successful: ${packet.srcIp}:${packet.l4Port} ➔ ${packet.dstIp} [Delivered]`, 'data');
        }
    }

    // CANVAS DRAWING/RENDERING
    render() {
        // Clear Canvas
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        // 1. Draw Controller links (Control plane)
        this.switches.forEach(sw => {
            this.drawControlPlaneLink(this.controllerNode.x, this.controllerNode.y, sw.x, sw.y);
        });

        // 2. Draw Physical Data links
        this.links.forEach(l => {
            const srcNode = this.nodes.find(n => n.id === l.src);
            const dstNode = this.nodes.find(n => n.id === l.dst);
            if (srcNode && dstNode) {
                this.drawDataLink(l, srcNode.x, srcNode.y, dstNode.x, dstNode.y);
            }
        });

        // 3. Draw Nodes (Hosts, Switches, Controller)
        this.nodes.forEach(n => {
            if (n.type === 'controller') {
                this.drawControllerNode(n);
            } else if (n.type === 'switch') {
                this.drawSwitchNode(n);
            } else if (n.type === 'host') {
                this.drawHostNode(n);
            }
        });

        // 4. Draw In-flight Packets
        this.packets.forEach(p => {
            this.drawPacket(p);
        });
    }

    drawControlPlaneLink(x1, y1, x2, y2) {
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x2, y2);
        this.ctx.strokeStyle = 'rgba(213, 0, 249, 0.15)'; // Translucent Purple
        this.ctx.lineWidth = 1.5;
        this.ctx.setLineDash([4, 6]);
        this.ctx.stroke();
        this.ctx.setLineDash([]); // Reset
    }

    drawDataLink(link, x1, y1, x2, y2) {
        this.ctx.beginPath();
        this.ctx.moveTo(x1, y1);
        this.ctx.lineTo(x2, y2);
        
        if (link.status === 'failed') {
            this.ctx.strokeStyle = 'var(--color-danger)';
            this.ctx.lineWidth = 2.5;
            this.ctx.setLineDash([5, 5]);
            this.ctx.stroke();
            this.ctx.setLineDash([]);
            
            // Draw Failed Text
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            this.ctx.fillStyle = 'var(--color-danger)';
            this.ctx.font = '10px var(--font-sans)';
            this.ctx.fillText("✕ DOWN", mx - 20, my - 6);
        } else {
            // Draw active/flowing link with thickness depending on load
            const baseWidth = 2.0;
            const extraWidth = link.load * 4.0;
            
            this.ctx.lineWidth = baseWidth + extraWidth;
            
            // Glow intensity depends on load
            if (link.load > 0.05) {
                this.ctx.strokeStyle = `rgba(0, 229, 255, ${0.15 + link.load * 0.35})`;
                this.ctx.shadowBlur = 8 + link.load * 12;
                this.ctx.shadowColor = 'var(--color-switch)';
                this.ctx.stroke();
                
                // Clear shadow for next drawings
                this.ctx.shadowBlur = 0;
            }
            
            // Base path stroke
            this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
            this.ctx.stroke();

            // Link labels (e.g. "10ms, 45%")
            // Only draw for Switch-to-Switch trunks
            if (!link.id.includes('H')) {
                const mx = (x1 + x2) / 2;
                const my = (y1 + y2) / 2;
                this.ctx.fillStyle = varColorForLoad(link.load);
                this.ctx.font = '9px var(--font-sans)';
                this.ctx.fillText(`${link.latency}ms, ${Math.round(link.load * 100)}%`, mx - 18, my - 6);
            }
        }
        
        function varColorForLoad(load) {
            if (load > 0.7) return '#ff1744'; // Red
            if (load > 0.4) return '#ffd600'; // Yellow
            return '#90a4ae'; // Grey
        }
    }

    drawControllerNode(node) {
        this.ctx.save();
        
        // Draw Hexagon for Controller
        const radius = 24;
        const sides = 6;
        
        this.ctx.beginPath();
        for (let i = 0; i < sides; i++) {
            const angle = (i * 2 * Math.PI) / sides;
            const x = node.x + radius * Math.cos(angle);
            const y = node.y + radius * Math.sin(angle);
            if (i === 0) this.ctx.moveTo(x, y);
            else this.ctx.lineTo(x, y);
        }
        this.ctx.closePath();
        
        // Fill
        this.ctx.fillStyle = 'rgba(213, 0, 249, 0.18)';
        this.ctx.fill();
        
        // Glow outline
        this.ctx.strokeStyle = 'var(--color-controller)';
        this.ctx.lineWidth = 2.5;
        this.ctx.shadowBlur = 12;
        this.ctx.shadowColor = 'var(--color-controller)';
        this.ctx.stroke();
        
        // Label
        this.ctx.shadowBlur = 0;
        this.ctx.fillStyle = '#fff';
        this.ctx.font = 'bold 11px var(--font-sans)';
        this.ctx.textAlign = 'center';
        this.ctx.fillText("SDN Controller", node.x, node.y - 32);
        
        this.ctx.fillStyle = 'var(--color-controller)';
        this.ctx.font = '10px var(--font-mono)';
        this.ctx.fillText(node.id, node.x, node.y + 4);
        
        this.ctx.restore();
    }

    drawSwitchNode(node) {
        this.ctx.save();
        const size = 32;
        const half = size / 2;

        // Draw Switch as Glowing Square
        this.ctx.fillStyle = 'rgba(0, 229, 255, 0.1)';
        this.ctx.fillRect(node.x - half, node.y - half, size, size);

        // Highlight switch currently inspected
        if (node.isInspected) {
            this.ctx.strokeStyle = '#fff';
            this.ctx.lineWidth = 3.0;
            this.ctx.shadowBlur = 15;
            this.ctx.shadowColor = 'var(--color-switch)';
        } else {
            this.ctx.strokeStyle = 'var(--color-switch)';
            this.ctx.lineWidth = 2.0;
            this.ctx.shadowBlur = 8;
            this.ctx.shadowColor = 'var(--color-switch)';
        }

        this.ctx.strokeRect(node.x - half, node.y - half, size, size);
        this.ctx.shadowBlur = 0;

        // Inside design (a horizontal cross like standard switch representations)
        this.ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
        this.ctx.lineWidth = 1.5;
        this.ctx.beginPath();
        this.ctx.moveTo(node.x - half + 6, node.y);
        this.ctx.lineTo(node.x + half - 6, node.y);
        this.ctx.moveTo(node.x, node.y - half + 6);
        this.ctx.lineTo(node.x, node.y + half - 6);
        this.ctx.stroke();

        // Label
        this.ctx.fillStyle = '#fff';
        this.ctx.font = '11px var(--font-sans)';
        this.ctx.textAlign = 'center';
        this.ctx.fillText(node.name, node.x, node.y - 24);

        // Draw Flow count badge above switch
        const rulesCount = node.flowTable.rules.length;
        if (rulesCount > 0) {
            this.ctx.beginPath();
            this.ctx.arc(node.x + 18, node.y - 18, 8, 0, 2 * Math.PI);
            this.ctx.fillStyle = 'var(--color-warning)';
            this.ctx.fill();
            this.ctx.fillStyle = '#000';
            this.ctx.font = 'bold 9px var(--font-sans)';
            this.ctx.fillText(rulesCount, node.x + 18, node.y - 15);
        }

        this.ctx.restore();
    }

    drawHostNode(node) {
        this.ctx.save();
        const radius = 14;

        this.ctx.beginPath();
        this.ctx.arc(node.x, node.y, radius, 0, 2 * Math.PI);
        
        // Host colors
        if (node.isZombie) {
            this.ctx.fillStyle = 'rgba(255, 23, 68, 0.2)';
            this.ctx.fill();
            this.ctx.strokeStyle = 'var(--color-danger)';
            this.ctx.shadowBlur = 12;
            this.ctx.shadowColor = 'var(--color-danger)';
        } else if (node.isServer) {
            this.ctx.fillStyle = 'rgba(41, 121, 255, 0.25)';
            this.ctx.fill();
            this.ctx.strokeStyle = 'var(--color-info)';
            this.ctx.shadowBlur = 10;
            this.ctx.shadowColor = 'var(--color-info)';
        } else {
            this.ctx.fillStyle = 'rgba(0, 230, 118, 0.15)';
            this.ctx.fill();
            this.ctx.strokeStyle = 'var(--color-host)';
            this.ctx.shadowBlur = 8;
            this.ctx.shadowColor = 'var(--color-host)';
        }
        
        this.ctx.lineWidth = 2.0;
        this.ctx.stroke();
        this.ctx.shadowBlur = 0;

        // Icon identifiers
        this.ctx.fillStyle = '#fff';
        this.ctx.font = 'bold 9px var(--font-sans)';
        this.ctx.textAlign = 'center';
        
        if (node.isZombie) {
            this.ctx.fillText("BOT", node.x, node.y + 3);
        } else if (node.isServer) {
            this.ctx.fillText("SRV", node.x, node.y + 3);
        } else {
            this.ctx.fillText(node.id, node.x, node.y + 3);
        }

        // Name and details display
        this.ctx.font = '10px var(--font-sans)';
        this.ctx.fillStyle = '#fff';
        this.ctx.fillText(node.name, node.x, node.y + 26);
        this.ctx.font = '9px var(--font-mono)';
        this.ctx.fillStyle = 'var(--text-secondary)';
        this.ctx.fillText(node.ip, node.x, node.y + 36);

        this.ctx.restore();
    }

    drawPacket(packet) {
        this.ctx.save();
        
        // Draw Packet as a glowing dot
        const size = packet.type === 'control' ? 5 : 7;
        
        this.ctx.beginPath();
        this.ctx.arc(packet.x, packet.y, size, 0, 2 * Math.PI);
        this.ctx.fillStyle = packet.color;
        
        // Glow effect
        this.ctx.shadowBlur = 10;
        this.ctx.shadowColor = packet.color;
        
        this.ctx.fill();
        this.ctx.shadowBlur = 0;

        // If it is a data packet, write protocol label above it lightly
        if (packet.type === 'data') {
            this.ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
            this.ctx.font = '8px var(--font-mono)';
            this.ctx.textAlign = 'center';
            this.ctx.fillText(packet.protocol, packet.x, packet.y - 8);
        }

        this.ctx.restore();
    }
}

// Instantiate engine when DOM finishes loading
window.addEventListener('DOMContentLoaded', () => {
    window.engine = new SimulationEngine();
});
