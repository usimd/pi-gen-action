import {PiGen} from '../src/pi-gen.js'
import * as fs from 'fs'
import type {Dirent} from 'fs'
import {DEFAULT_CONFIG, PiGenConfig} from '../src/pi-gen-config.js'
import {PiGenStages} from '../src/pi-gen-stages.js'
import * as exec from '@actions/exec'
import * as glob from '@actions/glob'
import * as core from '@actions/core'
import * as tmp from 'tmp'

vi.mock('fs', async importOriginal => {
  return {...(await importOriginal<typeof import('fs')>())}
})

vi.mock('@actions/exec', () => ({
  getExecOutput: vi.fn().mockResolvedValue({exitCode: 0} as exec.ExecOutput)
}))

vi.mock('@actions/glob', async importOriginal => {
  return {...(await importOriginal<typeof import('@actions/glob')>())}
})
vi.mock('@actions/core', async importOriginal => {
  return {...(await importOriginal<typeof import('@actions/core')>())}
})

vi.mock('../src/pi-gen-config.js', async importOriginal => {
  const actual =
    await importOriginal<typeof import('../src/pi-gen-config.js')>()
  return {
    ...actual,
    writeToFile: vi.fn()
  }
})

const mockPiGenDependencies = (
  stageDirectories = Object.values(PiGenStages),
  buildFiles = ['build-docker.sh', 'Dockerfile']
) => {
  vi.spyOn(fs.promises, 'stat').mockResolvedValueOnce({
    isDirectory: () => true
  } as fs.Stats)

  vi.spyOn(fs.promises, 'readdir').mockResolvedValueOnce([
    ...buildFiles.map(
      fileName =>
        ({
          name: fileName,
          isFile: () => true,
          isDirectory: () => false
        }) as Dirent<any>
    ),
    ...stageDirectories.map(
      stage =>
        ({
          name: stage,
          isDirectory: () => true,
          isFile: () => false
        }) as Dirent<any>
    )
  ])

  vi.spyOn(fs, 'realpathSync').mockImplementationOnce(p => `/${p.toString()}`)
}

describe('PiGen', () => {
  it.each(['invalid-pi-gen-path', tmp.fileSync().name])(
    'should fail on invalid pi-gen path = %s',
    async piGenPath => {
      await expect(
        async () => await PiGen.getInstance(piGenPath, DEFAULT_CONFIG)
      ).rejects.toThrow()
    }
  )

  it.each(['build-docker.sh', 'Dockerfile'])(
    'should fail if only pi-gen core build file %s is present and others missing',
    async buildFile => {
      mockPiGenDependencies(Object.values(PiGenStages), [buildFile])

      await expect(
        async () =>
          await PiGen.getInstance('pi-gen-dir', {
            ...DEFAULT_CONFIG,
            stageList: ['stage0']
          })
      ).rejects.toThrow()
    }
  )

  it('should fail on missing required stage entries at pi-gen path', async () => {
    mockPiGenDependencies(['stage0', 'stage1'])
    vi.spyOn(fs.promises, 'stat').mockResolvedValue({
      isDirectory: () => true
    } as fs.Stats)

    await expect(
      async () =>
        await PiGen.getInstance('pi-gen-dir', {
          ...DEFAULT_CONFIG,
          stageList: ['stage0', 'stage1', 'stage2']
        })
    ).rejects.toThrow()
  })

  it('mounts all stage paths as Docker volumes', async () => {
    const piGenDir = 'pi-gen'
    mockPiGenDependencies()
    vi.spyOn(fs, 'realpathSync')
      .mockReturnValueOnce('/any/stage/path')
      .mockReturnValueOnce('/pi-gen/stage0')
      .mockReturnValueOnce('/pigen-work')

    const piGen = await PiGen.getInstance(piGenDir, {
      stageList: ['/any/stage/path', '/pi-gen/stage0'],
      dockerOpts: ''
    } as PiGenConfig)
    await piGen.build()

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      '"./build-docker.sh"',
      ['-c', `/${piGenDir}/config`],
      expect.objectContaining({
        cwd: piGenDir,
        env: expect.objectContaining({
          PIGEN_DOCKER_OPTS: expect.stringContaining(
            '-v /any/stage/path:/any/stage/path -v /pi-gen/stage0:/pi-gen/stage0'
          )
        })
      })
    )
  })

  it.each([
    ['pi-gen-action', {BUILDX_BUILDER: 'pi-gen-action'}],
    [undefined, {}]
  ])('passes builder %s to build-docker.sh', async (builder, expected) => {
    mockPiGenDependencies()
    vi.spyOn(fs, 'realpathSync').mockReturnValue('/pi-gen')

    const piGen = await PiGen.getInstance('pi-gen', {
      stageList: ['/pi-gen/stage0'],
      dockerOpts: ''
    } as PiGenConfig)
    await piGen.build(false, builder)

    const env = vi.mocked(exec.getExecOutput).mock.lastCall?.[2]?.env
    expect(env?.BUILDX_BUILDER).toEqual(expected.BUILDX_BUILDER)
  })

  it('mounts cached work directory when workDirMount is set', async () => {
    const piGenDir = 'pi-gen'
    mockPiGenDependencies()
    vi.spyOn(fs, 'realpathSync')
      .mockReturnValueOnce('/pi-gen/stage0')
      .mockReturnValueOnce('/pigen-work')

    const piGen = await PiGen.getInstance(
      piGenDir,
      {
        stageList: ['/pi-gen/stage0'],
        dockerOpts: ''
      } as PiGenConfig,
      '/tmp/pi-gen-work'
    )
    await piGen.build()

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      '"./build-docker.sh"',
      ['-c', `/${piGenDir}/config`],
      expect.objectContaining({
        cwd: piGenDir,
        env: expect.objectContaining({
          PIGEN_DOCKER_OPTS: expect.stringContaining(
            '-v /tmp/pi-gen-work:/pi-gen/work'
          )
        })
      })
    )
  })

  it('passes custom docker opts', async () => {
    const piGenDir = 'pi-gen'
    mockPiGenDependencies()
    vi.spyOn(fs, 'realpathSync').mockReturnValueOnce('/pi-gen/stage0')

    const piGen = await PiGen.getInstance(piGenDir, {
      stageList: ['/pi-gen/stage0'],
      dockerOpts: '-v /foo:/bar'
    } as PiGenConfig)
    await piGen.build()

    expect(exec.getExecOutput).toHaveBeenCalledWith(
      '"./build-docker.sh"',
      ['-c', `/${piGenDir}/config`],
      expect.objectContaining({
        cwd: piGenDir,
        env: expect.objectContaining({
          PIGEN_DOCKER_OPTS: expect.stringContaining(
            '-v /foo:/bar -v /pi-gen/stage0:/pi-gen/stage0'
          )
        })
      })
    )
  })

  it('finds no exported images', async () => {
    const piGenDir = 'pi-gen'
    mockPiGenDependencies()
    vi.spyOn(glob, 'create').mockResolvedValue({
      glob: () => Promise.resolve([] as string[])
    } as glob.Globber)

    const piGen = await PiGen.getInstance(piGenDir, {
      stageList: ['/pi-gen/stage0', '/pi-gen-stage1']
    } as PiGenConfig)

    expect(await piGen.hasExportsConfigured()).toBeFalsy()
    expect(glob.create).toHaveBeenCalledWith('/pi-gen/stage0/EXPORT_IMAGE')
  })

  it('does not count a NOOBS-only directive as an image export', async () => {
    const stage = tmp.dirSync({unsafeCleanup: true})
    try {
      fs.writeFileSync(`${stage.name}/EXPORT_NOOBS`, '')
      const piGen = new PiGen(stage.name, {
        ...DEFAULT_CONFIG,
        stageList: [stage.name]
      })

      expect(await piGen.hasExportsConfigured()).toBe(false)
    } finally {
      stage.removeCallback()
    }
  })

  it('counts an image directive as an image export', async () => {
    const stage = tmp.dirSync({unsafeCleanup: true})
    try {
      fs.writeFileSync(`${stage.name}/EXPORT_IMAGE`, '')
      const piGen = new PiGen(stage.name, {
        ...DEFAULT_CONFIG,
        stageList: [stage.name]
      })

      expect(await piGen.hasExportsConfigured()).toBe(true)
    } finally {
      stage.removeCallback()
    }
  })

  it('does not create NOOBS directives for image exports', async () => {
    const stage = tmp.dirSync({unsafeCleanup: true})
    try {
      fs.writeFileSync(`${stage.name}/EXPORT_IMAGE`, '')
      mockPiGenDependencies()

      await PiGen.getInstance('pi-gen', {
        ...DEFAULT_CONFIG,
        stageList: [stage.name],
        exportLastStageOnly: 'false'
      })

      expect(fs.existsSync(`${stage.name}/EXPORT_NOOBS`)).toBe(false)
    } finally {
      stage.removeCallback()
    }
  })

  it('preserves existing NOOBS directives when configuring image exports', async () => {
    const stages = [
      tmp.dirSync({unsafeCleanup: true}),
      tmp.dirSync({unsafeCleanup: true})
    ]
    try {
      const noobsPath = `${stages[0].name}/EXPORT_NOOBS`
      fs.writeFileSync(noobsPath, 'custom')
      mockPiGenDependencies()

      await PiGen.getInstance('pi-gen', {
        ...DEFAULT_CONFIG,
        stageList: stages.map(stage => stage.name),
        exportLastStageOnly: 'true'
      })

      expect(fs.existsSync(noobsPath)).toBe(true)
      expect(fs.readFileSync(noobsPath, 'utf8')).toBe('custom')
    } finally {
      stages.forEach(stage => stage.removeCallback())
    }
  })

  it('throws an error when configuring empty stage list', async () => {
    await expect(
      async () =>
        await PiGen.getInstance('', {stageList: [] as string[]} as PiGenConfig)
    ).rejects.toThrow()
  })

  it('does not require a stage5 directory for Buster', async () => {
    const piGenDir = 'pi-gen'
    const busterStages = ['stage0', 'stage1', 'stage2', 'stage3', 'stage4']
    mockPiGenDependencies(busterStages)
    vi.spyOn(fs, 'realpathSync').mockReturnValueOnce('/pi-gen/stage0')
    vi.spyOn(fs, 'existsSync').mockReturnValue(true)
    vi.spyOn(fs, 'unlinkSync').mockReturnValue(undefined)
    // If user added a 'stage5', don't fail
    let config = {
      ...DEFAULT_CONFIG,
      release: 'buster',
      stageList: [...busterStages, 'stage5']
    } as PiGenConfig

    const pigen = PiGen.getInstance(piGenDir, config)

    await expect(pigen).resolves.not.toThrow()
  })

  it('configures only the last stage for image export', async () => {
    const stages = [
      tmp.dirSync({unsafeCleanup: true}),
      tmp.dirSync({unsafeCleanup: true})
    ]
    try {
      fs.writeFileSync(`${stages[0].name}/EXPORT_IMAGE`, '')
      mockPiGenDependencies()

      await PiGen.getInstance('pi-gen', {
        ...DEFAULT_CONFIG,
        stageList: stages.map(stage => stage.name),
        exportLastStageOnly: 'true'
      })

      expect(fs.existsSync(`${stages[0].name}/EXPORT_IMAGE`)).toBe(false)
      expect(fs.existsSync(`${stages[1].name}/EXPORT_IMAGE`)).toBe(true)
    } finally {
      stages.forEach(stage => stage.removeCallback())
    }
  })

  it.each([
    ['no stage message', false, 'info', 0],
    ['no stage message', true, 'info', 1],
    ['[00:00:00] stage message', false, 'info', 0],
    ['warning message', true, 'warning', 1],
    ['#6 [1/3] FROM docker.io', false, 'warning', 0],
    ['#7 [2/3] RUN', true, 'warning', 0],
    [' #6 [1/3] FROM docker.io', false, 'info', 0],
    ['   #7 [2/3] RUN', true, 'info', 1]
  ])(
    'handles log message "%s" correctly if verbose = %s',
    (line, verbose, stream, nCalls) => {
      vi.spyOn(core, 'info').mockImplementation(s => {})
      vi.spyOn(core, 'warning').mockImplementation(s => {})
      mockPiGenDependencies()

      const piGenSut = new PiGen('pi-gen', {
        ...DEFAULT_CONFIG,
        stageList: ['stage0']
      })
      piGenSut.logOutput(line, verbose, stream as 'info' | 'warning')

      expect(
        stream === 'info' ? core.info : core.warning
      ).toHaveBeenCalledTimes(nCalls)
    }
  )

  it.each([
    [['no stage message'], 0, 0, null],
    [['[00:00:00] Begin stage-name'], 1, 0, ['stage-name']],
    [['[00:00:00] End stage-name'], 0, 1, null]
  ])(
    'opens and closes log groups according to pi-gen status messages',
    (lines, startGroupCalls, endGroupCalls, startGroupValues) => {
      vi.spyOn(core, 'startGroup').mockImplementation(_ => {})
      vi.spyOn(core, 'endGroup').mockImplementation(() => null)
      mockPiGenDependencies()

      const piGenSut = new PiGen('pi-gen', {
        ...DEFAULT_CONFIG,
        stageList: ['stage0']
      })
      lines.forEach(line => piGenSut.logOutput(line, false, 'info'))

      if (startGroupCalls > 0) {
        expect(core.startGroup).toHaveBeenCalledTimes(startGroupCalls)
        startGroupValues?.forEach(groupName =>
          expect(core.startGroup).toHaveBeenCalledWith(groupName)
        )
      }

      if (endGroupCalls > 0) {
        expect(core.endGroup).toHaveBeenCalledTimes(endGroupCalls)
      }
    }
  )

  it('closes still open log groups if build crashes', async () => {
    vi.spyOn(fs, 'realpathSync').mockReturnValue('/pi-gen/stage0')
    vi.spyOn(core, 'endGroup')
    vi.spyOn(exec, 'getExecOutput').mockImplementationOnce((cmdLine, args) =>
      Promise.resolve({} as exec.ExecOutput)
    )

    const piGen = new PiGen('', {...DEFAULT_CONFIG, stageList: ['stage0']})
    piGen.openLogGroups = 2
    await piGen.build()

    expect(core.endGroup).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['none', [] as string[], undefined],
    ['xz', ['foo.img.xz', 'bar.img.xz'], 'foo.img.xz']
  ])(
    'resolves path to created image',
    async (compressionType, globResults, expectedResult) => {
      mockPiGenDependencies()
      vi.spyOn(glob, 'create').mockResolvedValue({
        glob: async () => globResults
      } as glob.Globber)

      const piGen = await PiGen.getInstance('pi-gen-dir', {
        deployCompression: compressionType,
        stageList: ['stage0']
      } as PiGenConfig)

      expect(await piGen.getLastImagePath()).toBe(expectedResult)
      expect(glob.create).toHaveBeenLastCalledWith(
        `pi-gen-dir/deploy/*.${
          compressionType == 'none' ? 'img' : compressionType
        }`,
        expect.anything()
      )
    }
  )
})
