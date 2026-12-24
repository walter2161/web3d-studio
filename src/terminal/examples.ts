// One-click examples shown in the terminal's "Exemplos" tab. Each is a
// complete script that only uses the public w3d API.
export interface TerminalExample { id: string; title: string; description: string; code: string }

const robot = `// ROBÔ — personagem articulado, materiais PBR, booleana e animação
w3d.clear()

const aco = w3d.material({ name: 'Aco', color: '#c3ccd6', metalness: 0.5, roughness: 0.38, texture: { type: 'metal', repeat: 2 } })
const grafite = w3d.material({ name: 'Grafite', color: '#3a414c', metalness: 0.3, roughness: 0.5 })
const neon = w3d.material({ name: 'Neon', color: '#00e5ff', emissive: '#00e5ff', emissiveIntensity: 2.5 })

// Plataforma: disco com um rebaixo feito por subtração booleana
const plataforma = await w3d.subtract(
  w3d.cylinder({ radius: 1.6, height: 0.3, pos: [0, 0.15, 0], radialSegments: 48 }),
  w3d.cylinder({ radius: 1.3, height: 0.2, pos: [0, 0.3, 0], radialSegments: 48 }),
  { name: 'Plataforma', material: grafite },
)
w3d.torus({ name: 'AnelNeon', radius: 1.45, tube: 0.03, pos: [0, 0.31, 0], material: neon })

// O robô fica de pé dentro do rebaixo (y = 0.2)
const robo = w3d.character({ type: 'robot', name: 'Robo', height: 2, pos: [0, 0.2, 0], material: aco, proportions: { shoulders: 1.2, head: 1.1, arms: 1.05 } })

// Olhos e núcleo do peito: objetos ligados às partes, acompanham pose e animação
const cabeca = robo.joint('head').bbox()
w3d.sphere({ name: 'Robo.olhoL', radius: 0.035, pos: [0.055, cabeca.center[1] + 0.01, cabeca.max[2]], material: neon, parent: robo.joint('head') }).mirror('x')
const peito = robo.joint('chest').bbox()
w3d.cylinder({ name: 'Robo.nucleo', radius: 0.09, height: 0.04, rot: [90, 0, 0], pos: [0, peito.center[1] + 0.05, peito.max[2]], material: neon, parent: robo.joint('chest') })

// Cenário e luzes
w3d.plane({ name: 'Piso', width: 8, depth: 8, material: { roughness: 0.85, texture: { type: 'checker', color1: '#4a515c', color2: '#5b6370', scale: 8 } } })
w3d.light('direct', { name: 'Chave', pos: [3, 6, 4], target: [0, 1, 0], intensity: 1.2, distance: 8 })
w3d.light('hemi', { name: 'Ambiente', pos: [-3, 5, 0], intensity: 0.6 })
w3d.light('omni', { name: 'Contra', pos: [-3, 2.5, -3], color: '#4d7cff', intensity: 0.5, castShadow: false })

// Acena de 0 a 100
robo.animate('wave', { start: 0, end: 100 })

await w3d.frameAll([robo, plataforma])
return { juntas: robo.joints().length, cena: w3d.inspect().totals }
`;

const creature = `// CRIATURA ORGÂNICA — SDF com união suave, marching cubes, escultura e skinTube
w3d.clear()

const pele = w3d.material({ name: 'Pele', roughness: 0.55, clearcoat: 0.5, texture: { type: 'skin', color1: '#3f8f6a', color2: '#a6dba0', scale: 10, repeat: 3 } })
const marfim = w3d.material({ name: 'Marfim', color: '#efe6cf', roughness: 0.35 })
const olho = w3d.material({ name: 'Olho', color: '#0d0d12', roughness: 0.05, clearcoat: 1 })

// Corpo: formas que se fundem; mirror "x" garante simetria
const s = w3d.sdf({ smooth: 0.3, resolution: 64, mirror: 'x' })
s.ellipsoid([0, 1.15, 0], [0.8, 0.65, 1.15])                       // tronco
 .capsule([0, 1.35, 0.85], [0, 1.75, 1.3], [0.42, 0.34])           // pescoço
 .ellipsoid([0, 1.85, 1.55], [0.46, 0.4, 0.55])                    // cabeça
 .capsule([0.5, 0.95, 0.75], [0.62, 0.14, 0.85], [0.24, 0.15])     // pernas da frente
 .capsule([0.5, 0.95, -0.7], [0.66, 0.14, -0.8], [0.27, 0.16])     // pernas de trás
 .capsule([0, 1.25, -1.0], [0, 1.7, -2.3], [0.32, 0.05])           // cauda
 .sphere([0.24, 1.98, 1.86], 0.1, { subtract: true, smooth: 0.06 })    // órbitas
 .capsule([0, 1.66, 2.02], [0.2, 1.7, 1.9], 0.04, { subtract: true, smooth: 0.03 }) // boca
const corpo = await s.build({ name: 'Criatura', material: pele })

// Escultura por código (com simetria)
corpo.sculpt({ pos: [0.45, 1.75, 0.35], radius: 0.5, strength: 0.14, type: 'inflate', symmetry: 'x' })
corpo.sculpt({ pos: [0, 1.82, -0.3], radius: 0.55, strength: 0.09, type: 'crease' })
corpo.sculpt({ pos: [0.3, 2.2, 1.5], radius: 0.3, strength: 0.1, type: 'grab', dir: [0.3, 1, -0.2], symmetry: 'x' })
corpo.smooth({ iterations: 1, strength: 0.25 })

// Chifres, olhos e espinhos ligados ao corpo
w3d.skinTube([[0.26, 2.2, 1.45], [0.42, 2.55, 1.25], [0.36, 2.9, 0.95]], [0.08, 0.05, 0.012], { name: 'Chifre', material: marfim, parent: corpo }).mirror('x')
w3d.sphere({ name: 'Olho', radius: 0.085, pos: [0.24, 1.97, 1.83], material: olho, parent: corpo }).mirror('x')
for (let i = 0; i < 7; i++) {
  const z = 0.75 - i * 0.33
  const h = 0.34 - Math.abs(i - 2.5) * 0.04
  w3d.cone({ name: 'Espinho', radius: 0.07, height: h, radialSegments: 10, pos: [0, 1.8 - i * 0.012 + h / 2 - 0.02, z], rot: [-12, 0, 0], material: marfim, parent: corpo })
}

// Chão e luz
w3d.plane({ name: 'Chao', width: 16, depth: 16, material: { roughness: 1, texture: { type: 'grass', repeat: 4 } } })
w3d.sky({ time: 15.5 })
w3d.camera({ name: 'Camera', pos: [5.5, 3.2, 6], target: [0, 1.3, 0.2], fov: 40 })

await w3d.frameAll(corpo)
return corpo.info()
`;

const village = `// VILAREJO — terreno, casas, poço, caminho, árvores e pedras instanciadas, entardecer
w3d.clear()
const r = w3d.random(7)

const chao = w3d.terrain({ name: 'Terreno', size: 110, segments: 96, seed: 21, height: 3.2, frequency: 2, octaves: 4 })
w3d.sky({ time: 17.2 })
w3d.fog({ near: 90, far: 420 })

// Casas em volta da praça, de frente para o centro
const casas = []
for (let i = 0; i < 9; i++) {
  const ang = (i / 9) * Math.PI * 2 + r.range(-0.12, 0.12)
  const dist = r.range(13, 18)
  const x = Math.cos(ang) * dist, z = Math.sin(ang) * dist
  casas.push(w3d.building({
    name: 'Casa', seed: i + 1,
    width: r.range(4.2, 6), depth: r.range(4, 5.5), floors: r.int(1, 2), floorHeight: 2.6,
    roof: r.pick(['gable', 'hip']),
    wallColor: r.pick(['#e8dcc0', '#d9c7a3', '#efe6d5', '#c9b79c']),
    roofColor: r.pick(['#8d4b32', '#6d4c41', '#7a3b2e']),
    pos: [x, w3d.heightAt(chao, x, z) - 0.25, z],
    rot: [0, Math.atan2(-x, -z) * 180 / Math.PI, 0],
  }))
}
w3d.group(casas, 'Casas')

// Poço de tijolos no centro
const y0 = w3d.heightAt(chao, 0, 0)
const tijolo = w3d.material({ name: 'Tijolo', roughness: 0.9, texture: { type: 'brick', repeat: [5, 1] } })
const madeira = w3d.material({ name: 'Madeira', roughness: 0.8, texture: { type: 'wood', repeat: 1 } })
const poco = w3d.tube({ name: 'Poco', radius1: 1.1, radius2: 0.85, height: 1, sides: 24, pos: [0, y0 + 0.4, 0], material: tijolo })
w3d.cylinder({ name: 'Poco.agua', radius: 0.85, height: 0.05, pos: [0, y0 + 0.55, 0], material: { color: '#2f7fa8', roughness: 0.05, opacity: 0.8 }, parent: poco })
w3d.box({ name: 'Poco.poste', width: 0.14, height: 1.9, depth: 0.14, pos: [1, y0 + 1.5, 0], material: madeira, parent: poco }).mirror('x')
w3d.pyramid({ name: 'Poco.telhado', width: 2.8, depth: 2.2, height: 0.9, pos: [0, y0 + 2.45, 0], material: { color: '#7a3b2e', roughness: 0.8 }, parent: poco })

// Caminho de terra saindo da praça, acompanhando o relevo
const trilha = []
for (let i = 0; i <= 14; i++) {
  const x = 2.5 + i * 3.4, z = Math.sin(i * 0.45) * 3.5
  trilha.push([x, w3d.heightAt(chao, x, z) + 0.07, z])
}
w3d.sweep([[-1.1, -0.04], [1.1, -0.04], [1.1, 0.04], [-1.1, 0.04]], trilha, { name: 'Caminho', material: { color: '#b59b6f', roughness: 1 } })

// Vegetação e pedras como instâncias (uma única chamada de desenho cada)
const livre = (x, y, z) => Math.hypot(x, z) > 23 && !(x > 0 && Math.abs(z - Math.sin((x - 2.5) / 3.4 * 0.45) * 3.5) < 3)
w3d.scatter(w3d.tree({ type: 'oak', height: 5, seed: 3 }), chao, { name: 'Carvalhos', count: 60, seed: 11, maxSlope: 25, scale: [0.7, 1.3], filter: livre })
w3d.scatter(w3d.tree({ type: 'pine', height: 6.5, seed: 5 }), chao, { name: 'Pinheiros', count: 45, seed: 4, maxSlope: 30, scale: [0.8, 1.4], filter: (x, y, z) => Math.hypot(x, z) > 34 })
w3d.scatter(w3d.rock({ seed: 2, size: 0.8 }), chao, { name: 'Pedras', count: 50, seed: 8, scale: [0.4, 1.5], align: true, sink: 0.12, filter: (x, y, z) => Math.hypot(x, z) > 7 })

// Um aldeão parado na praça
const aldeao = w3d.character({ type: 'humanoid', name: 'Aldeao', height: 1.7, color: '#c98f6b', pos: [3, w3d.heightAt(chao, 3, 2.5), 2.5], rot: [0, -130, 0] })
aldeao.animate('idle', { start: 0, end: 100 })

w3d.camera({ name: 'Camera', pos: [36, 17, 38], target: [0, 2, 0], fov: 42 })
await w3d.frameAll(casas)
return w3d.inspect().totals
`;

const island = `// ILHA — terreno erodido com cor por altura e inclinação, água, céu, névoa e vida instanciada
w3d.clear()

const ilha = w3d.terrain({
  name: 'Ilha', size: 140, segments: 128, seed: 42, height: 18, frequency: 3.2, octaves: 5,
  erosion: 0.45, island: 0.9, rockSlope: 38,
  colors: [
    { height: 0.0, color: '#d9c79a' }, { height: 0.085, color: '#d9c79a' }, { height: 0.12, color: '#86a857' },
    { height: 0.42, color: '#3f7a36' }, { height: 0.68, color: '#746f60' }, { height: 0.9, color: '#f1f1f1' },
  ],
})
const mar = 1.1
w3d.water({ name: 'Mar', size: 420, level: mar })
w3d.sky({ time: 9.5 })
w3d.fog({ near: 180, far: 900 })

// Praia: palmeiras; encostas: floresta; pedras por toda parte
w3d.scatter(w3d.tree({ type: 'palm', height: 5, seed: 2 }), ilha, { name: 'Palmeiras', count: 90, seed: 5, minHeight: mar + 0.25, maxHeight: mar + 1.6, maxSlope: 20, scale: [0.7, 1.3] })
w3d.scatter(w3d.tree({ type: 'oak', height: 6, seed: 9 }), ilha, { name: 'Floresta', count: 150, seed: 6, minHeight: mar + 1.6, maxHeight: 9.5, maxSlope: 30, scale: [0.7, 1.4] })
w3d.scatter(w3d.rock({ seed: 4, size: 1.3, detail: 1 }), ilha, { name: 'Pedras', count: 110, seed: 12, minHeight: mar - 0.6, scale: [0.4, 2.2], align: true, sink: 0.25 })

// Farol no ponto mais alto (perfil torneado)
let topo = [0, -1, 0]
for (const v of ilha.vertices()) if (v[1] > topo[1]) topo = v
const farol = w3d.lathe(
  [[0, 0], [1.5, 0], [1.15, 6.2], [1.6, 6.4], [1.6, 6.8], [0.95, 6.8], [0.95, 8.2], [1.3, 8.4], [0, 9.4]],
  { name: 'Farol', segments: 28, pos: [topo[0], topo[1] - 0.4, topo[2]], material: { color: '#f4f0e6', roughness: 0.55 } },
)
w3d.light('omni', { name: 'LuzDoFarol', pos: [topo[0], topo[1] + 7.1, topo[2]], color: '#ffd27a', intensity: 1.2, castShadow: false, parent: farol })

// Capim alto em volta do farol, apoiado no terreno
w3d.grass({ name: 'Capim', count: 2500, area: 16, height: 0.55, seed: 3, on: ilha, pos: [topo[0], 0, topo[2]] })

// Barco de madeira: casco por loft entre perfis
const barco = w3d.loft(
  [w3d.shape.polygon(3, 0.05), w3d.shape.rect(1.5, 0.7, 0.3), w3d.shape.rect(1.6, 0.75, 0.3), w3d.shape.polygon(3, 0.08)],
  [[-2.3, 0, 0], [-0.8, 0, 0], [0.9, 0, 0], [2.4, 0.25, 0]],
  { name: 'Barco', pos: [52, mar + 0.05, 20], rot: [0, 35, 0], material: { roughness: 0.7, texture: { type: 'wood', repeat: 2 } } },
)
w3d.cylinder({ name: 'Barco.mastro', radius: 0.05, height: 3, pos: [52, mar + 1.5, 20], material: '#5d4037', parent: barco })

w3d.camera({ name: 'Camera', pos: [95, 38, 95], target: [0, 5, 0], fov: 40 })
await w3d.frameAll(ilha)
return { topo: topo.map((n) => Math.round(n * 10) / 10), cena: w3d.inspect().totals }
`;

export const EXAMPLES: TerminalExample[] = [
  { id: 'robot', title: 'Robô', description: 'Personagem articulado com materiais PBR, plataforma por booleana e ciclo de aceno na timeline.', code: robot },
  { id: 'creature', title: 'Criatura orgânica', description: 'Corpo por SDF com união suave e marching cubes, escultura com simetria, chifres por skinTube.', code: creature },
  { id: 'village', title: 'Vilarejo', description: 'Terreno, casas em volta da praça, poço, caminho, árvores e pedras instanciadas, entardecer.', code: village },
  { id: 'island', title: 'Ilha', description: 'Terreno erodido colorido por altura e inclinação, mar, céu, névoa, floresta instanciada, farol e barco.', code: island },
];
