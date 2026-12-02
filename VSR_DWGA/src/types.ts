export type AnnotationTool = 'cloud' | 'rect' | 'circle' | 'arrow' | 'line' | 'freehand' | 'text' | 'eraser';

export type Tool = 'hand' | 'measure' | 'calibrate' | 'dimension' | 'area' | AnnotationTool;

export interface DwgAnnotation {
  id: string;
  type: 'cloud' | 'rect' | 'circle' | 'arrow' | 'line' | 'freehand' | 'text';
  points: Array<{ x: number; y: number }>;
  color: string;
  strokeWidth: number;
  text?: string;
  comment?: string;
  createdAt?: number;
}

export interface Calibration {
  world: number;
  realValue: number;
  unit: 'm' | 'cm' | 'mm';
}

export interface DimensionItem {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  text: string;
}

export interface AreaItem {
  pts: Array<{ x: number; y: number }>;
  text: string;
}

export interface SnapSettings {
  enableEndpoint: boolean;
  enableMidpoint: boolean;
  thresholdPx: number;
}

export interface DwgViewState {
  drawingName: string;
  filename?: string;
  fileId?: string;
  folder?: string;
  layout: string;
  cameraPosition: [number, number, number];
  controlsTarget: [number, number, number];
  zoom: number;
  frustumHeight: number;
  layerVisibility?: Record<string, boolean>;
  dimensions?: DimensionItem[];
  areas?: AreaItem[];
  annotations?: DwgAnnotation[];
  calibration?: Calibration | null;
}

export interface DwgViewpointData {
  id: string;
  userId: string;
  projectId?: string;
  title: string;
  description?: string;
  category: string;
  tags?: string[];
  date: number;
  type: '2d_dwg';
  previewImage?: string;
  sharedWith?: string[];
  sharedAccess?: Array<{ userId: string; permission: 'view' | 'edit' }>;
  status?: 'EN_PROGRESO' | 'COMPARTIDO' | 'PUBLICADO';
  camera?: {
    position: [number, number, number];
    target: [number, number, number];
    projection: 'Orthographic';
  };
  dwgState: DwgViewState;
}
