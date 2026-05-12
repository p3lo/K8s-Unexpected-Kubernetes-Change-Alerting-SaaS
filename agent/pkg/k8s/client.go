package k8s

import (
	"fmt"
	"os"
	"path/filepath"

	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
)

// NewClient creates a Kubernetes clientset.
// It tries in-cluster config first, then falls back to kubeconfig.
func NewClient(inCluster bool, kubeconfigPath string) (*kubernetes.Clientset, *rest.Config, error) {
	var config *rest.Config
	var err error

	if inCluster {
		config, err = rest.InClusterConfig()
		if err == nil {
			cs, err := kubernetes.NewForConfig(config)
			if err != nil {
				return nil, nil, fmt.Errorf("failed to create clientset from in-cluster config: %w", err)
			}
			return cs, config, nil
		}
		// In-cluster failed; try kubeconfig if path is available
	}

	// Try explicit kubeconfig path
	if kubeconfigPath != "" {
		config, err = clientcmd.BuildConfigFromFlags("", kubeconfigPath)
		if err == nil {
			cs, err := kubernetes.NewForConfig(config)
			if err != nil {
				return nil, nil, fmt.Errorf("failed to create clientset from kubeconfig %q: %w", kubeconfigPath, err)
			}
			return cs, config, nil
		}
	}

	// Try default kubeconfig location
	home, _ := os.UserHomeDir()
	defaultKubeconfig := filepath.Join(home, ".kube", "config")
	if _, statErr := os.Stat(defaultKubeconfig); statErr == nil {
		config, err = clientcmd.BuildConfigFromFlags("", defaultKubeconfig)
		if err == nil {
			cs, err := kubernetes.NewForConfig(config)
			if err != nil {
				return nil, nil, fmt.Errorf("failed to create clientset from default kubeconfig: %w", err)
			}
			return cs, config, nil
		}
	}

	return nil, nil, fmt.Errorf("unable to create k8s client: in-cluster=%v, kubeconfig=%q: %w", inCluster, kubeconfigPath, err)
}
