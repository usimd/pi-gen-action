import * as exec from '@actions/exec'
import * as core from '@actions/core'
import {
  BUILDER_NAME,
  removeBuilder,
  setupBuilder
} from '../src/docker-builder.js'

vi.mock('@actions/exec')
vi.mock('@actions/core')

function mockDocker(version: string, createExitCode = 0) {
  vi.mocked(exec.getExecOutput).mockImplementation(async (_cmd, args) =>
    args?.[0] === 'version'
      ? ({exitCode: 0, stdout: `${version}\n`, stderr: ''} as exec.ExecOutput)
      : ({
          exitCode: createExitCode,
          stdout: '',
          stderr: 'boom'
        } as exec.ExecOutput)
  )
}

describe('docker-builder', () => {
  beforeEach(() => vi.mocked(exec.getExecOutput).mockReset())

  it.each(['28.0.4', '29.4.3', '29.10.1', ''])(
    'should not create a builder for unaffected Docker version "%s"',
    async version => {
      mockDocker(version)

      await expect(setupBuilder()).resolves.toBeUndefined()
      expect(exec.getExecOutput).toHaveBeenCalledTimes(1)
    }
  )

  it('should create a docker-container builder for Docker 29.4.2', async () => {
    mockDocker('29.4.2')

    await expect(setupBuilder()).resolves.toBe(BUILDER_NAME)
    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'docker',
      expect.arrayContaining([
        'buildx',
        'create',
        BUILDER_NAME,
        'docker-container',
        'default-load=true'
      ]),
      expect.anything()
    )
  })

  it('should warn and fall back to the default builder if creation fails', async () => {
    mockDocker('29.4.2', 1)

    await expect(setupBuilder()).resolves.toBeUndefined()
    expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('boom'))
  })

  it('should remove the builder ignoring failures', async () => {
    vi.mocked(exec.getExecOutput).mockResolvedValue({
      exitCode: 1
    } as exec.ExecOutput)

    await removeBuilder()

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'docker',
      ['buildx', 'rm', BUILDER_NAME],
      expect.objectContaining({ignoreReturnCode: true})
    )
  })
})
