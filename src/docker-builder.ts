import * as core from '@actions/core'
import * as exec from '@actions/exec'

// Default seccomp profile denies socketcall, cutting off networking for pi-gen's i386 build container.
// https://github.com/moby/moby/issues/52506, https://github.com/actions/runner-images/issues/14790
const SOCKETCALL_BLOCKING_DOCKER_VERSIONS = ['29.4.2']

export const BUILDER_NAME = 'pi-gen-action'

async function getDockerServerVersion(): Promise<string> {
  const {stdout} = await exec.getExecOutput(
    'docker',
    ['version', '--format', '{{.Server.Version}}'],
    {silent: true, ignoreReturnCode: true}
  )
  return stdout.trim()
}

// BuildKit in a docker-container builder brings its own seccomp profile, unaffected by the daemon's.
export async function setupBuilder(): Promise<string | undefined> {
  const version = await getDockerServerVersion()
  if (!SOCKETCALL_BLOCKING_DOCKER_VERSIONS.includes(version)) {
    return undefined
  }

  core.info(
    `Docker ${version} blocks socketcall for 32-bit containers, building pi-gen image with a docker-container builder`
  )
  const {exitCode, stderr} = await exec.getExecOutput(
    'docker',
    [
      'buildx',
      'create',
      '--name',
      BUILDER_NAME,
      '--driver',
      'docker-container',
      '--driver-opt',
      'default-load=true',
      '--bootstrap'
    ],
    {silent: true, ignoreReturnCode: true}
  )
  if (exitCode !== 0) {
    core.warning(`Failed to create buildx builder: ${stderr.trim()}`)
    return undefined
  }
  return BUILDER_NAME
}

export async function removeBuilder(): Promise<void> {
  await exec.getExecOutput('docker', ['buildx', 'rm', BUILDER_NAME], {
    silent: true,
    ignoreReturnCode: true
  })
}
