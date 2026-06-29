import { FlowRule } from './network.js';

/**
 * Dijkstra Shortest Path Solver for Network Topology
 */
export function dijkstra(nodes, links, srcId, dstId, switches, loadBalancing = false) {
    const adjacency = {};
    
    // Initialize adjacency lists for active nodes
    nodes.forEach(n => {
        adjacency[n.id] = [];
    });

    // Populate adjacency list with active links
    links.forEach(l => {
        if (l.status === 'failed') return; // Skip broken links
        
        // Compute link weight.
        // Base weight is link latency.
        // If load balancing is enabled, add a penalty based on link utilization.
        let weight = l.latency; 
        if (loadBalancing) {
            // High utilization penalty: if link load is 80%, weight increases significantly.
            weight += l.load * 40; 
        }

        adjacency[l.src].push({ node: l.dst, weight, link: l });
        adjacency[l.dst].push({ node: l.src, weight, link: l });
    });

    const distances = {};
    const previous = {};
    const queue = [];

    nodes.forEach(n => {
        distances[n.id] = Infinity;
        previous[n.id] = null;
        queue.push(n.id);
    });

    distances[srcId] = 0;

    while (queue.length > 0) {
        // Sort queue to get node with smallest distance
        queue.sort((a, b) => distances[a] - distances[b]);
        const current = queue.shift();

        if (current === dstId) break;
        if (distances[current] === Infinity) break;

        const neighbors = adjacency[current] || [];
        for (const neighbor of neighbors) {
            if (!queue.includes(neighbor.node)) continue;
            
            const alt = distances[current] + neighbor.weight;
            if (alt < distances[neighbor.node]) {
                distances[neighbor.node] = alt;
                previous[neighbor.node] = current;
            }
        }
    }

    // Reconstruct path
    if (distances[dstId] === Infinity) return null; // No path found

    const path = [];
    let curr = dstId;
    while (curr !== null) {
        path.unshift(curr);
        curr = previous[curr];
    }
    return { path, cost: distances[dstId] };
}

/**
 * SDN Controller Class
 * Simulates a central controller (like Ryu or OpenDaylight)
 */
export class SDNController {
    constructor() {
        this.id = 'C1';
        this.name = 'SDN Controller C1';
        this.macTable = new Map(); // MAC -> { switchId, port }
        this.ipTable = new Map();  // IP -> Host ID
        this.firewallRules = [];   // Array of { srcIp, dstIp, action: 'DROP'|'ALLOW' }
        
        // Scenario Toggles
        this.loadBalancerEnabled = false;
        this.firewallEnabled = false;
        this.ddosMitigationEnabled = false;
        
        // Monitoring Stats
        this.cpuLoad = 1.2;
        this.packetInCount = 0;
        this.lastSecondPacketIn = 0;
        this.rulesInstalledCount = 0;
        
        // For DDoS tracking: SwitchId-Port -> List of timestamps
        this.packetInWindow = new Map(); 
        this.mitigatedPorts = new Set(); // Set of "SwitchId:Port" currently blocked
    }

    reset() {
        this.macTable.clear();
        this.ipTable.clear();
        this.firewallRules = [];
        this.loadBalancerEnabled = false;
        this.firewallEnabled = false;
        this.ddosMitigationEnabled = false;
        this.cpuLoad = 1.2;
        this.packetInCount = 0;
        this.lastSecondPacketIn = 0;
        this.rulesInstalledCount = 0;
        this.packetInWindow.clear();
        this.mitigatedPorts.clear();
    }

    /**
     * Map host IPs to their respective Host IDs for controller discovery.
     */
    registerHosts(hosts) {
        hosts.forEach(h => {
            this.ipTable.set(h.ip, h.id);
        });
    }

    /**
     * Set a firewall rule (Proactive or Reactive policy matching)
     */
    addFirewallRule(srcIp, dstIp, action = 'DROP') {
        this.firewallRules.push({ srcIp, dstIp, action });
    }

    /**
     * Main OpenFlow Switch-to-Controller Interface
     * Handles OFPT_PACKET_IN message events.
     */
    handlePacketIn(switchNode, packet, inPort, engine) {
        this.packetInCount++;
        this.lastSecondPacketIn++;
        this.cpuLoad = Math.min(100, this.cpuLoad + 4.5); // Add processing overhead
        
        const timestamp = new Date().toLocaleTimeString();
        engine.log(`[${timestamp}] [OFPT_1.3] RECV PACKET_IN from Switch ${switchNode.id} (Ingress Port: ${inPort}, Src: ${packet.srcIp}, Dst: ${packet.dstIp})`, 'control');

        // --- DDoS MONITORING & MITIGATION BLOCK ---
        if (this.ddosMitigationEnabled) {
            const flowKey = `${switchNode.id}:${inPort}`;
            const now = Date.now();
            
            if (!this.packetInWindow.has(flowKey)) {
                this.packetInWindow.set(flowKey, []);
            }
            
            const times = this.packetInWindow.get(flowKey);
            times.push(now);
            
            // Filter timestamps within the last 1 second window
            const recentTimes = times.filter(t => now - t < 1000);
            this.packetInWindow.set(flowKey, recentTimes);
            
            // DDoS Detection: if Packet-In rate on this ingress port exceeds 15 pkts/s
            if (recentTimes.length > 15 && !this.mitigatedPorts.has(flowKey)) {
                this.mitigatedPorts.add(flowKey);
                engine.log(`[ALERT] Anomaly Detected! Packet-In Storm on ${switchNode.id} Port ${inPort} (>15 pkts/sec). Spoofed IPs suspected.`, 'alarm');
                engine.triggerDDoSAlert(switchNode.id, inPort);
                
                // Dynamically install a high-priority DROP rule on the switch edge port (Mitigation)
                const ddosDropRule = new FlowRule({
                    priority: 500, // Top priority
                    match: { in_port: inPort },
                    actions: [{ type: 'drop' }],
                    idleTimeout: 12, // Temp ban (12 seconds)
                    hardTimeout: 20
                });
                
                switchNode.flowTable.addRule(ddosDropRule);
                this.rulesInstalledCount++;
                
                engine.log(`[${timestamp}] [OFPT_1.3] SEND FLOW_MOD (S1) -> ADD MATCH: in_port=${inPort} ACTIONS: DROP (Idle Timeout: 12s) - DDoS Mitigated`, 'control');
                
                // Mark zombie hosts visually
                engine.hosts.forEach(h => {
                    if (h.connectedSwitch === switchNode.id && h.connectedPort === inPort) {
                        h.isZombie = true;
                    }
                });
                return; // Stop processing this packet
            }
        }

        // --- MAC LEARNING ---
        // Learn the switch and ingress port associated with the source MAC address
        this.macTable.set(packet.srcMac, { switchId: switchNode.id, port: inPort });

        // --- FIREWALL RULES CHECKING (Reactive Policy) ---
        if (this.firewallEnabled) {
            const matchesRule = this.firewallRules.find(rule => 
                (rule.srcIp === packet.srcIp || rule.srcIp === '*') && 
                (rule.dstIp === packet.dstIp || rule.dstIp === '*')
            );

            if (matchesRule && matchesRule.action === 'DROP') {
                engine.log(`[FIREWALL BLOCK] Host ${packet.srcIp} unauthorized to access ${packet.dstIp}. Dynamic drop rule applied.`, 'alarm');
                
                // Dynamically install a Drop rule on the ingress switch
                const dropRule = new FlowRule({
                    priority: 400,
                    match: {
                        ipv4_src: packet.srcIp,
                        ipv4_dst: packet.dstIp
                    },
                    actions: [{ type: 'drop' }],
                    idleTimeout: 30, // Drop rules persist for 30s
                    hardTimeout: 60
                });
                
                switchNode.flowTable.addRule(dropRule);
                this.rulesInstalledCount++;
                
                engine.log(`[${timestamp}] [OFPT_1.3] SEND FLOW_MOD (${switchNode.id}) -> ADD MATCH: ip_src=${packet.srcIp}, ip_dst=${packet.dstIp} ACTIONS: DROP`, 'control');
                
                // Drop current packet
                packet.isDropped = true;
                return;
            }
        }

        // --- ROUTING / PATH CALCULATION ---
        // Retrieve destination Host Node
        const dstHostId = this.ipTable.get(packet.dstIp);
        if (!dstHostId) {
            // Destination IP is not active or unknown: Flood packet (OpenFlow Flood behavior)
            engine.log(`[${timestamp}] Destination IP ${packet.dstIp} location unknown. Flooding packet on all ports.`, 'warning');
            this.sendPacketOut(switchNode.id, packet, 'flood', engine);
            return;
        }

        const dstHost = engine.hosts.find(h => h.id === dstHostId);
        
        // Find destination location switch details
        const dstLocation = this.macTable.get(dstHost.mac);
        
        if (!dstLocation) {
            // Target MAC has not been learned yet.
            // Packet-Out with actions = FLOOD to locate host.
            engine.log(`[${timestamp}] MAC ${dstHost.mac} not in learning table. Flooding packet.`, 'warning');
            this.sendPacketOut(switchNode.id, packet, 'flood', engine);
            return;
        }

        // Target switch ID where the destination host is connected
        const targetSwitchId = dstLocation.switchId;

        // Calculate path using Dijkstra
        const allNodes = [...engine.switches, ...engine.hosts];
        const routeResult = dijkstra(allNodes, engine.links, switchNode.id, targetSwitchId, engine.switches, this.loadBalancerEnabled);

        if (!routeResult || routeResult.path.length === 0) {
            engine.log(`[ERROR] No active path found from Switch ${switchNode.id} to Switch ${targetSwitchId}. Packet dropped.`, 'alarm');
            packet.isDropped = true;
            return;
        }

        const switchPath = routeResult.path; // e.g. ['S1', 'S2', 'S4']
        
        // Push flow rules along the computed path (FLOW_MOD)
        // We traverse the switches in the path to pre-install flow rules
        for (let i = 0; i < switchPath.length; i++) {
            const swId = switchPath[i];
            const sw = engine.switches.find(s => s.id === swId);
            
            let outPortNum;
            if (i === switchPath.length - 1) {
                // If it is the last switch on the path, send it directly to the target host's port
                outPortNum = dstHost.connectedPort;
            } else {
                // Otherwise, send to the port connecting to the next switch on the computed path
                const nextSwId = switchPath[i + 1];
                outPortNum = sw.getPortForNeighbor(nextSwId);
            }

            if (outPortNum !== null) {
                // Create matching rule for bidirectional traffic
                const routeRule = new FlowRule({
                    priority: 200,
                    match: {
                        ipv4_src: packet.srcIp,
                        ipv4_dst: packet.dstIp
                    },
                    actions: [{ type: 'output', port: outPortNum }],
                    idleTimeout: 15, // Expires after 15s of inactivity
                    hardTimeout: 60  // Expires after 1 minute regardless
                });
                
                sw.flowTable.addRule(routeRule);
                this.rulesInstalledCount++;
                
                engine.log(`[${timestamp}] [OFPT_1.3] SEND FLOW_MOD (${sw.id}) -> ADD MATCH: ip_src=${packet.srcIp}, ip_dst=${packet.dstIp} ACTIONS: output:port${outPortNum}`, 'control');
            }
        }

        // Send a Packet-Out to the ingress switch to start forwarding the buffered packet
        const ingressOutPort = switchNode.getPortForNeighbor(switchPath[1] || dstHostId);
        this.sendPacketOut(switchNode.id, packet, ingressOutPort, engine);
    }

    /**
     * Send OFPT_PACKET_OUT message to switch.
     */
    sendPacketOut(switchId, packet, outputPort, engine) {
        const timestamp = new Date().toLocaleTimeString();
        const sw = engine.switches.find(s => s.id === switchId);
        
        if (!sw) return;

        engine.log(`[${timestamp}] [OFPT_1.3] SEND PACKET_OUT to Switch ${switchId} (Output: port ${outputPort})`, 'control');

        // If flooding, send packet to all ports except the ingress port
        if (outputPort === 'flood') {
            // Visual trigger: packet splits and is sent along all links
            engine.triggerVisualFlood(sw, packet);
        } else {
            // Normal packet delivery path setup
            const dstNodeId = sw.ports[outputPort];
            if (dstNodeId) {
                engine.routePacketAlongPath(packet, [sw.id, ...engine.getPathFromSwitchToTarget(sw.id, packet.dstIp)]);
            }
        }
    }

    /**
     * Periodic CPU cooling and monitor updates
     */
    tick(dt) {
        // CPU load cools down over time (approaches 1.2% idle load)
        this.cpuLoad = Math.max(1.2, this.cpuLoad - (dt * 15));
        
        // Decay packet-in rate count
        this.lastSecondPacketIn = Math.max(0, this.lastSecondPacketIn - (dt * this.lastSecondPacketIn));
    }
}
