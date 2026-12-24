export {
	detectFramework,
	type DetectedFramework,
	type FrameworkDetectionResult,
} from "./framework-detector.ts";

export {
	EphemeralBuildOrchestrator,
	FlyMicroVmDriver,
	InMemoryCdnOffloader,
	LocalEphemeralMicroVmDriver,
	S3CdnOffloader,
	type BlueGreenSwapOptions,
	type BlueGreenSwapResult,
	type BuildArtifactFile,
	type CdnOffloadResult,
	type CdnOffloader,
	type CollectedArtifacts,
	type EphemeralBuildInput,
	type EphemeralBuildResult,
	type FlyMicroVmDriverOptions,
	type LocalEphemeralMicroVmDriverOptions,
	type LocalMicroVmRecord,
	type MicroVmDriver,
	type MicroVmExecResult,
	type MicroVmHandle,
	type MicroVmSpec,
	type S3CdnOffloaderOptions,
} from "./builder.ts";

export {
	FlyMachinesAdapter,
	type DeployEnvironment,
	type FlyBlueGreenDeployInput,
	type FlyBlueGreenDeployResult,
	type FlyMachine,
	type FlyMachineConfig,
	type FlyMachinesAdapterOptions,
} from "./orchestrators/fly-machines.ts";

export {
	FlySpritesAdapter,
	type FlySpritesAdapterOptions,
	type SpritePreview,
	type SpritePreviewInput,
	type SpritePreviewStatus,
} from "./orchestrators/fly-sprites.ts";

export {
	K8sByocAdapter,
	type K8sByocManifests,
	type K8sByocRenderOptions,
} from "./orchestrators/k8s-byoc.ts";

export {
	CONTROL_PLANE_COLLECTIONS,
	createControlPlane,
	type ControlPlaneInstance,
	type ControlPlaneOptions,
} from "./control-plane.ts";
