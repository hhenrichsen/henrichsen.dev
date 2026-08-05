export interface MotionCanvasBlock {
  hash: string;
  code: string;
  lang?: string;
  title?: string;
  caption?: string;
  autoplay?: boolean;
  width?: number;
  height?: number;
  sourceFile?: string;
  hasSlides?: boolean;
}
