import * as core from '@actions/core'
import {ExecOutput} from '@actions/exec'
import {PiGen} from './pi-gen.js'
import {PiGenConfig} from './pi-gen-config.js'
import {removeBuilder, setupBuilder} from './docker-builder.js'

export async function build(
  piGenDir: string,
  userConfig: PiGenConfig,
  workDirMount?: string
): Promise<void> {
  let execOutput: ExecOutput | undefined
  let builder: string | undefined
  try {
    core.startGroup('Running pi-gen build')

    const verbose = core.getBooleanInput('verbose-output')

    const piGen = await PiGen.getInstance(piGenDir, userConfig, workDirMount)

    if (!(await piGen.hasExportsConfigured())) {
      throw new Error('No image exports are configured, check your config.')
    }

    builder = await setupBuilder()
    execOutput = await piGen.build(verbose, builder)

    if (execOutput.exitCode != 0) {
      throw new Error(
        `pi-gen build failed with exit code ${execOutput.exitCode}`
      )
    }

    core.setOutput('image-path', await piGen.getLastImagePath())
  } catch (error) {
    throw new Error(
      `${(error as Error)?.message ?? error}\n${execOutput?.stderr
        .split('\n')
        .slice(-10)
        .join('\n')}`
    )
  } finally {
    if (builder) {
      await removeBuilder()
    }
    core.endGroup()
  }
}
