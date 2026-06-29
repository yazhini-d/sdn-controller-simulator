/**
 * SDN Network Models and Representation Classes
 */

// Unique ID Generator
let ruleIdCounter = 1;
export function getNextRuleId() {
    return `rule_${ruleIdCounter++}`;
}

/**
 * Flow Rule Class
 * Models a single entry in a Switch Flow Table.
 */
export class FlowRule {
    constructor({
        priority = 100,
        match = {},
        actions = [],
        idleTimeout = 0, // 0 = permanent
        hardTimeout = 0  // 0 = permanent
    }) {
        this.id = getNextRuleId();
        this.priority = priority;
        this.match = match; // e.g. { in_port, eth_src, eth_dst, ipv4_src, ipv4_dst, ip_proto, l4_port }
        this.actions = actions; // e.g. [ { type: 'output', port: 2 } ] or [ { type: 'drop' } ]
        this.packetCount = 0;
        this.byteCount = 0;
        this.idleTimeout = idleTimeout;
        this.hardTimeout = hardTimeout;
        
        this.createdAt = Date.now();
        this.lastMatched = Date.now();
        this.age = 0; // in seconds
        this.idleAge = 0; // in seconds since last match
    }

    /**
     * Checks if a data packet matches this rule.
     */
    matches(packet, inPort) {
        const m = this.match;
        
        if (m.in_port !== undefined && m.in_port !== inPort) return false;
        if (m.eth_src !== undefined && m.eth_src !== packet.srcMac) return false;
        if (m.eth_dst !== undefined && m.eth_dst !== packet.dstMac) return false;
        if (m.ipv4_src !== undefined && m.ipv4_src !== packet.srcIp) return false;
        if (m.ipv4_dst !== undefined && m.ipv4_dst !== packet.dstIp) return false;
        if (m.ip_proto !== undefined && m.ip_proto !== packet.protocol) return false;
        if (m.l4_port !== undefined && m.l4_port !== packet.l4Port) return false;
        
        return true;
    }

    /**
     * Increment match counters.
     */
    incrementStats(packetSize = 64) {
        this.packetCount++;
        this.byteCount += packetSize;
        this.lastMatched = Date.now();
        this.idleAge = 0;
    }

    /**
     * Progress timeout ages. Returns true if expired.
     */
    tick(dt) {
        this.age += dt;
        this.idleAge += dt;
        
        if (this.hardTimeout > 0 && this.age >= this.hardTimeout) {
            return true; // Hard timeout expired
        }
        if (this.idleTimeout > 0 && this.idleAge >= this.idleTimeout) {
            return true; // Idle timeout expired
        }
        return false;
    }
}

/**
 * Flow Table Class
 * Models the flow rules directory inside a Switch.
 */
export class FlowTable {
    constructor() {
        this.rules = [];
    }

    addRule(rule) {
        // Remove rule with identical match/priority to overwrite it if it exists
        this.rules = this.rules.filter(r => !this._isMatchIdentical(r.match, rule.match) || r.priority !== rule.priority);
        this.rules.push(rule);
        // Sort by priority descending
        this.rules.sort((a, b) => b.priority - a.priority);
    }

    removeRule(ruleId) {
        this.rules = this.rules.filter(r => r.id !== ruleId);
    }

    clear() {
        this.rules = [];
    }

    /**
     * Find matching rule for a packet. Returns the rule, or null if miss.
     */
    matchPacket(packet, inPort) {
        for (const rule of this.rules) {
            if (rule.matches(packet, inPort)) {
                rule.incrementStats(packet.size);
                return rule;
            }
        }
        return null; // Table Miss
    }

    /**
     * Update rule timeout ages. Returns list of expired rules.
     */
    tick(dt) {
        const expired = [];
        this.rules = this.rules.filter(rule => {
            const isExpired = rule.tick(dt);
            if (isExpired) {
                expired.push(rule);
                return false;
            }
            return true;
        });
        return expired;
    }

    _isMatchIdentical(m1, m2) {
        const keys1 = Object.keys(m1);
        const keys2 = Object.keys(m2);
        if (keys1.length !== keys2.length) return false;
        return keys1.every(k => m1[k] === m2[k]);
    }
}

/**
 * Switch Class
 * Models an OpenFlow Switch node.
 */
export class Switch {
    constructor(id, name, x, y) {
        this.id = id;
        this.name = name;
        this.type = 'switch';
        this.x = x;
        this.y = y;
        this.ports = {}; // PortNum -> NeighborId
        this.flowTable = new FlowTable();
        this.buffer = new Map(); // PacketID -> BufferedPacket object
        this.bufferIdCounter = 1;
        this.packetsProcessed = 0;
        this.isInspected = false;
    }

    /**
     * Store packet in switch buffer and return a buffer ID.
     */
    bufferPacket(packet) {
        const bufId = this.bufferIdCounter++;
        this.buffer.set(bufId, packet);
        return bufId;
    }

    /**
     * Retrieve and delete packet from buffer.
     */
    retrievePacket(bufId) {
        const p = this.buffer.get(bufId);
        this.buffer.delete(bufId);
        return p;
    }

    /**
     * Get local port connected to a specific neighbor node ID.
     */
    getPortForNeighbor(neighborId) {
        for (const [port, node] of Object.entries(this.ports)) {
            if (node === neighborId) return parseInt(port, 10);
        }
        return null;
    }
}

/**
 * Host Class
 * Models a terminal client/server node.
 */
export class Host {
    constructor(id, name, mac, ip, x, y, connectedSwitch, connectedPort) {
        this.id = id;
        this.name = name;
        this.type = 'host';
        this.mac = mac;
        this.ip = ip;
        this.x = x;
        this.y = y;
        this.connectedSwitch = connectedSwitch;
        this.connectedPort = connectedPort;
        this.isZombie = false; // Used for DDoS attackers
        this.isServer = id === 'H2'; // H2 acts as web server in scenarios
        this.activeTraffic = false;
    }
}

/**
 * Link Class
 * Models cables connecting Controller, Switches, and Hosts.
 */
export class Link {
    constructor(id, srcId, dstId, srcPort, dstPort, capacity = 100, latency = 5) {
        this.id = id;
        this.src = srcId;
        this.dst = dstId;
        this.srcPort = srcPort; // local port index of srcId connecting to this link
        this.dstPort = dstPort; // local port index of dstId connecting to this link
        this.capacity = capacity; // in Mbps
        this.latency = latency; // in ms
        this.status = 'active'; // 'active' or 'failed'
        this.load = 0; // Current utilization (0.0 to 1.0)
        this.bitsPerSec = 0;
        this.activeTrafficCount = 0; // visual density of packets on link
    }
}

/**
 * Packet Class
 * Models both control plane (OpenFlow) and data plane packet entities.
 */
export class Packet {
    constructor({
        type = 'data', // 'data' or 'control'
        srcNodeId,
        dstNodeId,
        
        // Data plane headers
        srcMac = '',
        dstMac = '',
        srcIp = '',
        dstIp = '',
        protocol = 'TCP', // TCP, UDP, ICMP, HTTP
        l4Port = 80,
        size = 64, // in bytes
        
        // Control plane fields
        controlType = null, // 'packet-in', 'packet-out', 'flow-mod', 'port-status'
        controlPayload = null, // Nested data packet
        
        // Visual travel parameters
        path = [], // Array of Node IDs representing full route
        speed = 1.8
    }) {
        this.id = `pkt_${Math.random().toString(36).substr(2, 9)}`;
        this.type = type;
        this.srcNodeId = srcNodeId;
        this.dstNodeId = dstNodeId;
        
        // Headers
        this.srcMac = srcMac;
        this.dstMac = dstMac;
        this.srcIp = srcIp;
        this.dstIp = dstIp;
        this.protocol = protocol;
        this.l4Port = l4Port;
        this.size = size;
        
        // Control
        this.controlType = controlType;
        this.controlPayload = controlPayload;
        
        // Path trace
        this.path = path;
        this.currentPathIndex = 0;
        this.progress = 0; // Progress along current segment [0, 1]
        this.speed = speed;
        
        // Visual coordinates (will be computed during ticks)
        this.x = 0;
        this.y = 0;
        this.isArrived = false;
        this.isDropped = false;
        
        // Color assigning based on type/protocol
        this.color = this._assignColor();
    }

    _assignColor() {
        if (this.type === 'control') {
            if (this.controlType === 'packet-in') return '#e040fb'; // Purple
            if (this.controlType === 'flow-mod') return '#b388ff'; // Violet
            if (this.controlType === 'packet-out') return '#8c9eff'; // Indigo
            return '#ff80ab';
        }
        
        // Data plane color
        switch (this.protocol) {
            case 'ICMP': return '#00e676'; // Ping (Green)
            case 'TCP': return '#00e5ff';  // TCP (Electric Blue)
            case 'UDP': return '#ffd600';  // UDP (Amber)
            case 'HTTP': return '#2979ff'; // HTTP (Blue)
            default: return '#eceff1';
        }
    }

    /**
     * Get current source and target nodes of the packet journey segment.
     */
    getCurrentNodes() {
        if (this.currentPathIndex >= this.path.length - 1) return null;
        return {
            srcId: this.path[this.currentPathIndex],
            dstId: this.path[this.currentPathIndex + 1]
        };
    }
}
