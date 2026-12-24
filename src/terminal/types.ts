// Shared types for the Walt3D Terminal. SceneObject mirrors the record the
// interface keeps in its scene state (Studio3D), so everything the terminal
// creates is the very same kind of object the UI creates.
export type Vec3 = [number, number, number];

export interface SceneModifier { id: string; type: string; params: any; active: boolean }

export interface SceneObject {
  id: string;
  name?: string;
  type: string;
  position: Vec3;
  rotation: Vec3; // radians, XYZ Euler
  scale: Vec3;
  color: string;
  material?: any;
  visible?: boolean;
  locked?: boolean;
  geometry?: any;
  modifiers?: SceneModifier[];
  ref?: { current: any };
  lightData?: any;
  cameraData?: any;
  groupId?: string;
  groupOpen?: boolean;
  isGroup?: boolean;
  parentId?: string | null;
  properties?: any;
}

export interface Keyframe {
  id: string;
  objectId: string;
  frame: number;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  inTangent: Vec3;
  outTangent: Vec3;
}
export interface AnimationTrack {
  objectId: string;
  objectName: string;
  keyframes: Keyframe[];
  showTrajectory: boolean;
}

/** Indexed triangle mesh in plain arrays — what gets stored on a mesh object. */
export interface MeshData {
  positions: number[];
  indices: number[];
  uvs?: number[];
  colors?: number[];
  /** Original polygons (quads/n-gons) when known; used by Catmull-Clark. */
  polys?: number[][];
}

export interface RunResult {
  ok: boolean;
  result?: any;
  logs: Array<{ level: 'log' | 'warn' | 'error' | 'info'; text: string; image?: string }>;
  error?: string;
  line?: number;
}
