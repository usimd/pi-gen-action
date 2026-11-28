import * as exec from '@actions/exec'
import * as core from '@actions/core'
import {
  getExecOptions,
  getInstalledPackages,
  removeRunnerComponents
} from '../src/increase-runner-disk-size.js'

vi.mock('@actions/exec', async importOriginal => {
  return {...(await importOriginal<typeof import('@actions/exec')>())}
})
vi.mock('@actions/core', async importOriginal => {
  return {...(await importOriginal<typeof import('@actions/core')>())}
})

describe('Increasing runner disk size', () => {
  it('should prune Docker system, remove defined host paths and invoke apt', async () => {
    vi.spyOn(exec, 'getExecOutput').mockImplementation(
      (commandLine, args, options) => {
        if (commandLine === 'sh') {
          return Promise.resolve({stdout: ' 12345 '} as exec.ExecOutput)
        } else if (commandLine === 'dpkg-query') {
          return Promise.resolve({
            stdout: 'ii apache2\nrc nginx\n'
          } as exec.ExecOutput)
        } else {
          return Promise.resolve({} as exec.ExecOutput)
        }
      }
    )
    vi.spyOn(core, 'getBooleanInput').mockReturnValueOnce(true)

    await removeRunnerComponents()

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'sudo',
      expect.arrayContaining(['docker', 'system', 'prune']),
      expect.anything()
    )

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'sudo',
      expect.arrayContaining(['sh', '-c', expect.stringContaining('01_nodoc')]),
      expect.anything()
    )

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'sudo',
      expect.arrayContaining([
        'sh',
        '-c',
        expect.stringContaining('update-alternatives --remove-all')
      ]),
      expect.anything()
    )

    // We no longer call systemctl mask; dpkg config excludes docs/man/info instead

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'sudo',
      expect.arrayContaining(['rm', '-rf']),
      expect.anything()
    )

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'sudo',
      ['apt', '-o', 'APT::Solver=internal', 'purge', 'apache2'],
      expect.anything()
    )

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'sudo',
      expect.arrayContaining([
        'sh',
        '-c',
        'apt-get autoremove && apt-get autoclean'
      ]),
      expect.anything()
    )

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'sudo',
      expect.arrayContaining(['swapoff', '-a']),
      expect.anything()
    )
  })

  it('should skip apt purge when no listed package is installed', async () => {
    vi.spyOn(exec, 'getExecOutput').mockImplementation(commandLine =>
      Promise.resolve({
        stdout: commandLine === 'sh' ? ' 12345 ' : ''
      } as exec.ExecOutput)
    )
    vi.spyOn(core, 'getBooleanInput').mockReturnValueOnce(false)

    await removeRunnerComponents()

    expect(exec.getExecOutput).not.toHaveBeenCalledWith(
      'sudo',
      expect.arrayContaining(['purge']),
      expect.anything()
    )
  })

  it('should return only installed packages, deduplicated', async () => {
    vi.spyOn(exec, 'getExecOutput').mockResolvedValueOnce({
      stdout: 'ii ghc\nii ghc\nrc php8.1-common\nun google-cloud-cli\n'
    } as exec.ExecOutput)

    await expect(
      getInstalledPackages(['ghc*', 'php8*', 'google-cloud-cli'])
    ).resolves.toEqual(['ghc'])
    expect(exec.getExecOutput).toHaveBeenCalledWith(
      'dpkg-query',
      expect.arrayContaining(['-W', 'ghc*', 'php8*', 'google-cloud-cli']),
      expect.objectContaining({ignoreReturnCode: true})
    )
  })

  it('should invoke execution log callbacks only when verbose', async () => {
    vi.spyOn(core, 'info')
    const opts = getExecOptions('docker-system-prune', true)

    opts.listeners?.stdline('test')
    opts.listeners?.errline('test')

    expect(core.info).toHaveBeenCalledTimes(2)
  })
})
