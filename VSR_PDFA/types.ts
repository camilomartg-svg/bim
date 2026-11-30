
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface Calibration {
  pixels: number;
  realValue: number;
  unit: string;
}

export type Tool = 
  | 'select' 
  | 'hand' 
  | 'measure' 
  | 'calibrate' 
  | 'cloud' 
  | 'rect' 
  | 'circle' 
  | 'line' 
  | 'freehand';

export interface PdfAnnotation {
  id: string;
  type: 'cloud' | 'rect' | 'circle' | 'line' | 'freehand' | 'measure';
  color: string;
  comment?: string;
  page: number;
  // Unscaled points on the PDF page (relative to canvas width/height in unscaled points)
  points: { x: number; y: number }[];
  measuredDistance?: string;
  createdAt: number;
}

export interface ViewpointShareEntry {
  userId: string;
  permission: 'view' | 'edit';
}

export interface PdfViewpointData {
  id: string;
  userId: string;
  projectId?: string;
  title: string;
  description: string;
  date: number;
  category: string;
  tags: string[];
  type: '2d_pdf';
  previewImage?: string;
  sharedWith?: string[];
  sharedAccess?: ViewpointShareEntry[];
  status?: string;
  camera: {
    position: number[];
    target: number[];
    projection: string;
  };
  pdfState: {
    drawingName: string;
    filename?: string;
    fileId?: string;
    folder?: string;
    page: number;
    scale: number;
    rotation: number;
    panX: number;
    panY: number;
  };
  annotations: PdfAnnotation[];
}

