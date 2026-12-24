export interface K8sByocRenderOptions {
	name: string;
	namespace?: string;
	image: string;
	apiReplicas?: number;
	apiMinReplicas?: number;
	apiMaxReplicas?: number;
	workerReplicas?: number;
	adminReplicas?: number;
	apiPort?: number;
	adminPort?: number;
	clamdImage?: string;
	clamdPort?: number;
	ingressHost: string;
	ingressClassName?: string;
	mcpDevEnabled?: boolean;
	mcpProdEnabled?: boolean;
}

export interface K8sByocManifests {
	apiDeployment: string;
	apiService: string;
	apiHpa: string;
	workerDeployment: string;
	adminDeployment: string;
	adminService: string;
	adminNetworkPolicy: string;
	clamdDeployment: string;
	clamdService: string;
	ingress: string;
}

export class K8sByocAdapter {
	renderManifests(opts: K8sByocRenderOptions): K8sByocManifests {
		const ns = opts.namespace ?? "cakebase";
		const apiReplicas = opts.apiReplicas ?? 2;
		const apiMinReplicas = opts.apiMinReplicas ?? 2;
		const apiMaxReplicas = opts.apiMaxReplicas ?? 10;
		const workerReplicas = opts.workerReplicas ?? 1;
		const adminReplicas = opts.adminReplicas ?? 1;
		const apiPort = opts.apiPort ?? 8080;
		const adminPort = opts.adminPort ?? 8081;
		const clamdImage = opts.clamdImage ?? "clamav/clamav:1.4";
		const clamdPort = opts.clamdPort ?? 3310;
		const ingressClass = opts.ingressClassName ?? "nginx";
		const mcpDev = opts.mcpDevEnabled ? "true" : "false";
		const mcpProd = opts.mcpProdEnabled ? "true" : "false";

		const apiDeployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${opts.name}-api
  namespace: ${ns}
  labels:
    app: ${opts.name}
    role: api
spec:
  replicas: ${apiReplicas}
  selector:
    matchLabels:
      app: ${opts.name}
      role: api
  template:
    metadata:
      labels:
        app: ${opts.name}
        role: api
    spec:
      containers:
        - name: api
          image: ${opts.image}
          args: ["serve", "--role=api", "--port=${apiPort}"]
          ports:
            - containerPort: ${apiPort}
          env:
            - name: MCP_DEV_ENABLED
              value: "${mcpDev}"
            - name: MCP_PROD_ENABLED
              value: "${mcpProd}"
            - name: CLAMD_HOST
              value: "${opts.name}-clamd"
            - name: CLAMD_PORT
              value: "${clamdPort}"
          readinessProbe:
            httpGet:
              path: /readyz
              port: ${apiPort}
            initialDelaySeconds: 5
            periodSeconds: 10
          livenessProbe:
            httpGet:
              path: /healthz
              port: ${apiPort}
            initialDelaySeconds: 15
            periodSeconds: 20`;

		const apiService = `apiVersion: v1
kind: Service
metadata:
  name: ${opts.name}-api
  namespace: ${ns}
spec:
  selector:
    app: ${opts.name}
    role: api
  ports:
    - name: http
      port: 80
      targetPort: ${apiPort}`;

		const apiHpa = `apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: ${opts.name}-api
  namespace: ${ns}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: ${opts.name}-api
  minReplicas: ${apiMinReplicas}
  maxReplicas: ${apiMaxReplicas}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70`;

		const workerDeployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${opts.name}-worker
  namespace: ${ns}
  labels:
    app: ${opts.name}
    role: worker
spec:
  replicas: ${workerReplicas}
  selector:
    matchLabels:
      app: ${opts.name}
      role: worker
  template:
    metadata:
      labels:
        app: ${opts.name}
        role: worker
    spec:
      containers:
        - name: worker
          image: ${opts.image}
          args: ["serve", "--role=worker"]
          env:
            - name: MCP_DEV_ENABLED
              value: "${mcpDev}"
            - name: MCP_PROD_ENABLED
              value: "${mcpProd}"
            - name: CLAMD_HOST
              value: "${opts.name}-clamd"
            - name: CLAMD_PORT
              value: "${clamdPort}"`;

		const adminDeployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${opts.name}-admin
  namespace: ${ns}
  labels:
    app: ${opts.name}
    role: admin
spec:
  replicas: ${adminReplicas}
  selector:
    matchLabels:
      app: ${opts.name}
      role: admin
  template:
    metadata:
      labels:
        app: ${opts.name}
        role: admin
    spec:
      containers:
        - name: admin
          image: ${opts.image}
          args: ["serve", "--role=admin", "--port=${adminPort}"]
          ports:
            - containerPort: ${adminPort}
          env:
            - name: MCP_DEV_ENABLED
              value: "${mcpDev}"
            - name: MCP_PROD_ENABLED
              value: "${mcpProd}"`;

		const adminService = `apiVersion: v1
kind: Service
metadata:
  name: ${opts.name}-admin
  namespace: ${ns}
spec:
  type: ClusterIP
  selector:
    app: ${opts.name}
    role: admin
  ports:
    - name: admin
      port: ${adminPort}
      targetPort: ${adminPort}`;

		const adminNetworkPolicy = `apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: ${opts.name}-admin-internal-only
  namespace: ${ns}
spec:
  podSelector:
    matchLabels:
      app: ${opts.name}
      role: admin
  policyTypes:
    - Ingress
  ingress:
    - from:
        - namespaceSelector:
            matchLabels:
              cakebase.io/admin-access: "true"
      ports:
        - protocol: TCP
          port: ${adminPort}`;

		const clamdDeployment = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${opts.name}-clamd
  namespace: ${ns}
  labels:
    app: ${opts.name}
    role: clamd
spec:
  replicas: 1
  selector:
    matchLabels:
      app: ${opts.name}
      role: clamd
  template:
    metadata:
      labels:
        app: ${opts.name}
        role: clamd
    spec:
      containers:
        - name: clamd
          image: ${clamdImage}
          ports:
            - containerPort: ${clamdPort}`;

		const clamdService = `apiVersion: v1
kind: Service
metadata:
  name: ${opts.name}-clamd
  namespace: ${ns}
spec:
  type: ClusterIP
  selector:
    app: ${opts.name}
    role: clamd
  ports:
    - name: clamd
      port: ${clamdPort}
      targetPort: ${clamdPort}`;

		const ingress = `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: ${opts.name}-ingress
  namespace: ${ns}
spec:
  ingressClassName: ${ingressClass}
  rules:
    - host: ${opts.ingressHost}
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: ${opts.name}-api
                port:
                  number: 80`;

		return {
			apiDeployment,
			apiService,
			apiHpa,
			workerDeployment,
			adminDeployment,
			adminService,
			adminNetworkPolicy,
			clamdDeployment,
			clamdService,
			ingress,
		};
	}

	renderAllYaml(opts: K8sByocRenderOptions): string {
		const m = this.renderManifests(opts);
		return [
			m.apiDeployment,
			m.apiService,
			m.apiHpa,
			m.workerDeployment,
			m.adminDeployment,
			m.adminService,
			m.adminNetworkPolicy,
			m.clamdDeployment,
			m.clamdService,
			m.ingress,
		].join("\n---\n");
	}
}
