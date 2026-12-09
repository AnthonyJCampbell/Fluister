// SPEC §4.4.2: the transcription pipeline behind the Transcriber port. S16 wires it in the composition root.
export {
  createTranscriber,
  defaultFilter,
  type FilterInput,
  type FilterOutput,
  type PipelineParams,
  type TranscriberDeps,
} from './pipeline';
