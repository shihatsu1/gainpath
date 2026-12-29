import { ExercisePlayer } from '@ttf-player/index'

;(window as unknown as { GPViewer?: { ExercisePlayer: typeof ExercisePlayer } }).GPViewer = {
  ExercisePlayer,
}
